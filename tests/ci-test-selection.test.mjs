import assert from 'node:assert/strict';
import test from 'node:test';
import {access, readFile, readdir} from 'node:fs/promises';
import {posix} from 'node:path';
import {BROWSER_GROUPS, BROWSER_GROUP_ARGUMENTS, runBrowserGroup} from '../scripts/ci/browser-runner.mjs';
import {photoOcrSuitePlan, PHOTO_OCR_SHARD_COUNT} from './property-photo-ocr-cases.mjs';
import {CI_JOB_IDS, BROWSER_GROUP_IDS, UI_BROWSER_GROUP_IDS, OCR_BROWSER_GROUP_IDS, MAX_CHANGED_PATHS, EMAIL_BACKEND_PATHS, TEST_OWNERS, SOURCE_OWNERS, FULL_VALIDATION_PATHS, classifyPath, selectTests} from '../scripts/ci/select-tests.mjs';

const root = new URL('../', import.meta.url);
const selected = (...paths) => selectTests({paths});
const fullCoverage = value => {
  assert.equal(value.mode, 'full');
  assert.deepEqual(value.jobs, [...CI_JOB_IDS]);
  assert.deepEqual(value.browserGroups, [...BROWSER_GROUP_IDS]);
  assert.equal(value.backendMode, 'integration');
};

test('agent instruction files select no test groups and never expand another change', () => {
  for (const path of ['AGENTS.md', 'agents.md', 'docs/AGENTS.md', '.github/AGENTS.md', 'scripts/ci/AGENTS.md', 'backend/Otthonra.Api/AGENTS.md']) {
    assert.deepEqual(classifyPath(path), {kind: 'ignored'}, path);
    const plan = selected(path);
    assert.equal(plan.mode, 'selected'); assert.deepEqual(plan.jobs, []); assert.deepEqual(plan.browserGroups, []); assert.equal(plan.backendMode, 'none');
    assert.deepEqual(selected(path, 'dist/location-map.css'), selected('dist/location-map.css'));
    fullCoverage(selected(path, 'backend/Otthonra.Api/Program.cs'));
    fullCoverage(selectTests({paths: [path], forceFull: true}));
  }
});

test('email-only backend sources and tests select pure backend tests without SQL or browsers', () => {
  const paths = [...EMAIL_BACKEND_PATHS, 'backend/Otthonra.Tests/TransactionalEmailTests.cs'];
  for (const path of paths) {
    const plan = selected(path);
    assert.equal(classifyPath(path).kind, 'selected');
    assert.equal(plan.mode, 'selected'); assert.deepEqual(plan.jobs, ['build-and-test']);
    assert.deepEqual(plan.browserGroups, []); assert.equal(plan.backendMode, 'unit');
  }
  assert.equal(selected(...paths, 'AGENTS.md').backendMode, 'unit');
});

test('backend coverage unions promote unit to integration without hiding frontend or SQL changes', () => {
  const email = EMAIL_BACKEND_PATHS[0], database = 'backend/Otthonra.Tests/MatchingTests.cs';
  for (const paths of [[email, database], [database, email], ['AGENTS.md', email, database]]) {
    const plan = selected(...paths);
    assert.equal(plan.mode, 'selected'); assert.deepEqual(plan.jobs, ['build-and-test']); assert.equal(plan.backendMode, 'integration');
  }
  const mixed = selected(email, 'dist/app.js');
  assert.deepEqual(mixed.jobs, ['static-checks', 'browser-tests', 'build-and-test']);
  assert.deepEqual(mixed.browserGroups, [...UI_BROWSER_GROUP_IDS]); assert.equal(mixed.backendMode, 'unit');
  fullCoverage(selected(email, 'backend/Otthonra.Api/Program.cs'));
});

test('DEV deployment helpers have explicit mocked configuration coverage without SQL or browsers', () => {
  for (const path of ['scripts/gcp/bootstrap-dev.py', 'scripts/gcp/prepare-run.mjs', 'scripts/gcp/prepare-site.mjs', 'scripts/gcp/r2-direct-upload-cors.json']) {
    assert.equal(classifyPath(path).kind, 'selected');
    const plan = selected(path);
    assert.deepEqual(plan.jobs, ['static-checks']); assert.deepEqual(plan.browserGroups, []); assert.equal(plan.backendMode, 'none');
  }
  const plan = selected('AGENTS.md', 'backend/Otthonra.Api/TransactionalEmail.cs',
    'backend/Otthonra.Tests/TransactionalEmailTests.cs', 'docs/EMAIL.md',
    'scripts/gcp/bootstrap-dev.py', 'scripts/gcp/prepare-run.mjs', 'scripts/gcp/prepare-site.mjs',
    'tests/gcp-bootstrap.test.mjs', 'tests/gcp-deployment.test.mjs', 'tests/gcp-run-config.test.mjs');
  assert.equal(plan.mode, 'selected'); assert.deepEqual(plan.jobs, ['static-checks', 'build-and-test']);
  assert.deepEqual(plan.browserGroups, []); assert.equal(plan.backendMode, 'unit');
});

test('activity badges have static and workspace coverage without starting a database',()=>{
 const source=selected('dist/activity-presentation.js');assert.equal(source.mode,'selected');assert.deepEqual(source.jobs,['static-checks','browser-tests']);assert.deepEqual(source.browserGroups,['workspace']);
 const unit=selected('tests/activity-presentation.test.mjs');assert.equal(unit.mode,'selected');assert.deepEqual(unit.jobs,['static-checks']);assert.deepEqual(unit.browserGroups,[]);
});
const expectedBrowsers = [
  'tests/browser.test.mjs', 'tests/street-search-browser.test.mjs',
  'tests/attributes-browser.test.mjs', 'tests/areas-browser.test.mjs',
  'tests/neighborhood-search-browser.test.mjs', 'tests/neighborhood-map-browser.test.mjs',
  'tests/wizard-dock-browser.test.mjs', 'tests/seller-form-browser.test.mjs',
  'tests/broker-browser.test.mjs', 'tests/interaction-browser.test.mjs', 'tests/connection-requests-browser.test.mjs',
  'tests/matching-browser.test.mjs', 'tests/seller-feedback-browser.test.mjs',
  'tests/conversation-layout-browser.test.mjs', 'tests/property-photo-browser.test.mjs', 'tests/property-photo-processing-browser.test.mjs', 'tests/onboarding-browser.test.mjs',
  'tests/public-listings-browser.test.mjs', 'tests/landing-refund-browser.test.mjs',
  'tests/tab-resume-browser.test.mjs', 'tests/activity-notifications-browser.test.mjs'
];

test('known map styling selects rendering and public detail coverage without a database', () => {
  for (const path of ['dist/location-map.css', 'dist/vendor/maplibre/maplibre-gl.css',
    'dist/vendor/maplibre/maplibre-gl.mjs', 'dist/vendor/maplibre/maplibre-gl-worker.mjs']) {
    const plan = selected(path);
    assert.equal(plan.mode, 'selected', path);
    assert.deepEqual(plan.jobs, ['static-checks', 'browser-tests'], path);
    assert.deepEqual(plan.browserGroups, ['map', 'onboarding'], path);
  }
});

test('map JavaScript includes transitive demo matching and every client consumer', async () => {
  assert.match(await readFile(new URL('dist/model.js', root), 'utf8'), /import\(['"]\.\/location-map\.js['"]\)/);
  const plan = selected('dist/location-map.js');
  assert.equal(plan.mode, 'selected');
  assert.deepEqual(plan.jobs, ['static-checks', 'browser-tests']);
  assert.deepEqual(plan.browserGroups, [...UI_BROWSER_GROUP_IDS]);
});

test('public listing presentation includes signed-in discovery consumers', () => {
  for (const path of ['dist/public-listings.js', 'dist/public-listings.css', 'dist/matching-presentation.js', 'dist/listing-entry.js']) {
    const plan = selected(path);
    assert.equal(plan.mode, 'selected');
    assert.deepEqual(plan.jobs, ['static-checks', 'browser-tests']);
    assert.deepEqual(plan.browserGroups, ['workspace', 'onboarding']);
  }
});

test('frontend controllers select frontend contracts and browsers without API or database jobs', () => {
  for (const path of ['dist/app.js', 'dist/interest.js', 'dist/attribute-card-art.js']) {
    const plan = selected(path);
    assert.equal(plan.mode, 'selected');
    assert.deepEqual(plan.jobs, ['static-checks', 'browser-tests'], path);
    assert.deepEqual(plan.browserGroups, path === 'dist/interest.js' ? ['workspace', 'onboarding'] : [...UI_BROWSER_GROUP_IDS]);
  }
});

test('campaign presentation selects prerender, packaging and public-browser checks without SQL', () => {
  for (const path of ['dist/campaign-pages.js', 'dist/campaign-pages.css']) {
    const plan = selected(path);
    assert.equal(plan.mode, 'selected');
    assert.deepEqual(plan.jobs, ['static-checks', 'browser-tests']);
    assert.deepEqual(plan.browserGroups, ['onboarding']);
  }
  for (const path of ['tests/campaign-pages.test.mjs', 'tests/public-pages.test.mjs', 'tests/onboarding.test.mjs', 'tests/listing-entry.test.mjs', 'tests/gcp-deployment.test.mjs']) {
    assert.deepEqual(selected(path).jobs, ['static-checks'], path);
  }
});

test('the actual buyer campaign change set never selects API, schema, catalogue or importer jobs', () => {
  const plan = selected('dist/app.js', 'dist/campaign-pages.js', 'dist/campaign-pages.css', 'tests/frontend.test.mjs', 'tests/public-listings-browser.test.mjs');
  assert.equal(plan.mode, 'selected');
  assert.deepEqual(plan.jobs, ['static-checks', 'browser-tests']);
  assert.deepEqual(plan.browserGroups, [...UI_BROWSER_GROUP_IDS]);
});

test('shared styles exercise all browser layouts without starting a database', () => {
  const plan = selected('dist/style.css');
  assert.equal(plan.mode, 'selected');
  assert.deepEqual(plan.jobs, ['static-checks', 'browser-tests']);
  assert.deepEqual(plan.browserGroups, [...UI_BROWSER_GROUP_IDS]);
});

test('ordinary reviewed CSS and UI controllers never select algorithm-only OCR groups',async()=>{
 for(const path of Object.keys(SOURCE_OWNERS).filter(path=>path.endsWith('.css'))){
  assert.ok(selected(path).browserGroups.every(group=>!OCR_BROWSER_GROUP_IDS.includes(group)),path);
 }
 for(const path of ['dist/app.js','dist/model.js','dist/api.js','dist/style.css'])assert.deepEqual(selected(path).browserGroups,[...UI_BROWSER_GROUP_IDS],path);
 const source=await readFile(new URL('tests/property-photo-processing-browser.test.mjs',root),'utf8');
 assert.match(source,/page\.goto\(new URL\('\/runtime-config\.js',origin\)\.href\)/,'The algorithm harness must not load app/CSS startup');
});

test('the two explicit OCR executions preserve all116 cases and run lifecycle contracts once',()=>{
 const full=photoOcrSuitePlan(),first=photoOcrSuitePlan(BROWSER_GROUP_ARGUMENTS['photo-ocr-1']),second=photoOcrSuitePlan(BROWSER_GROUP_ARGUMENTS['photo-ocr-2']);
 assert.equal(PHOTO_OCR_SHARD_COUNT,2);assert.deepEqual(Object.keys(BROWSER_GROUP_ARGUMENTS),[...OCR_BROWSER_GROUP_IDS]);
 assert.equal(full.shard,null);assert.equal(full.runContracts,true);assert.equal(full.cases.length,116);
 assert.equal(full.cases.filter(c=>c.positive).length,88);assert.equal(full.cases.filter(c=>!c.positive).length,28);
 assert.deepEqual([first.cases.length,second.cases.length],[58,58]);
 assert.deepEqual([first.runContracts,second.runContracts],[true,false]);
 const ids=full.cases.map(c=>c.id),a=first.cases.map(c=>c.id),b=second.cases.map(c=>c.id);
 assert.equal(new Set(ids).size,116);assert.equal(new Set([...a,...b]).size,116);
 assert.deepEqual([...a,...b].sort(),[...ids].sort());assert.deepEqual(a.filter(id=>b.includes(id)),[]);
 assert.deepEqual(photoOcrSuitePlan(['--ocr-shard=1']).cases.map(c=>c.id),a);
 for(const args of [null,'1',[1],[null],['--ocr-shard=0'],['--ocr-shard=3'],['--ocr-shard=01'],['--unknown'],['--ocr-shard=1','--ocr-shard=2']])assert.throws(()=>photoOcrSuitePlan(args));
});

test('browser runner rejects unreviewed groups and non-loopback origins before starting a suite',async()=>{
 for(const group of ['unknown','toString','__proto__','photo-ocr-1 --unknown'])await assert.rejects(runBrowserGroup(group,'http://127.0.0.1:3000'),/Unknown static browser/);
 for(const origin of ['https://127.0.0.1:3000','http://example.test','http://localhost:3000/not-root','http://localhost:3000/?skip=1'])await assert.rejects(runBrowserGroup('photo-ocr-1',origin),/plain loopback HTTP origin/);
});

test('documentation retains static policy checks and skips heavy groups', () => {
  const plan = selected('README.md', 'backend/README.md', 'docs/CI-TESTING.md',
    'docs/MATCHING.md', 'dist/THIRD-PARTY-NOTICES.txt', 'LICENSE');
  assert.equal(plan.mode, 'selected');
  assert.deepEqual(plan.jobs, ['static-checks']);
  assert.deepEqual(plan.browserGroups, []);
});

test('homepage carousel sources and tests have explicit frontend-only ownership',()=>{
 for(const path of ['dist/landing-carousel.js','dist/landing-carousel.css']){const plan=selected(path);assert.equal(classifyPath(path).kind,'selected');assert.deepEqual(plan.jobs,['static-checks','browser-tests']);assert.deepEqual(plan.browserGroups,['onboarding']);}
 assert.deepEqual(selected('tests/landing-carousel.test.mjs').jobs,['static-checks']);
});
test('persistent message read helper has explicit shared full-validation ownership', () => {
  const path = 'backend/Otthonra.Api/ConversationMessages.cs';
  assert.deepEqual(classifyPath(path), {kind: 'full'});
  fullCoverage(selected(path));
});

test('removed server OCR and benchmark paths retain conservative deletion coverage', () => {
  for (const path of ['backend/Otthonra.Api/PhotoContactRedaction.cs',
    'backend/Otthonra.Tests/PhotoContactRedactionTests.cs',
    'backend/Otthonra.PhotoBench/Otthonra.PhotoBench.csproj', 'backend/Otthonra.PhotoBench/Program.cs',
    'scripts/benchmark-photo-ocr.mjs', '.devcontainer/Dockerfile']) {
    assert.deepEqual(classifyPath(path), {kind: 'full'}, path);
    fullCoverage(selected(path));
  }
  for (const path of ['backend/tesseract-LICENSE.txt', 'backend/leptonica-LICENSE.txt', 'docs/PHOTO-OCR.md'])
    assert.deepEqual(selected(path).jobs, ['static-checks']);
});

test('client photo processing and every pinned worker, model and encoder asset have exact frontend ownership',async()=>{
 const paths=[
  'scripts/prepare-photo-detector.py','scripts/prepare-photo-recognizer.py','scripts/photo-kernels.c',
  'dist/property-photo-input.js','dist/property-photo-processing.js','dist/property-photo-processing-core.js',
  'dist/property-photo-worker.js','dist/property-photo-scene-ocr.js','dist/property-photo-runtime.js','dist/property-photo-policy.js',
  'dist/property-photo-kernels.js','dist/property-photo-detector.js','dist/property-photo-recognizer.js','dist/property-photo-rec-layers.js',
  // Deletions of the retired client assets must still exercise the OCR browser suites.
  'dist/vendor/photo-scene-ocr/ort-wasm-simd-threaded.mjs','dist/vendor/photo-scene-ocr/ort-wasm-simd-threaded.wasm',
  'dist/vendor/photo-scene-ocr/ppocrv5-mobile-det.onnx','dist/vendor/photo-scene-ocr/ppocrv6-small-rec-index.onnx'
 ];
 async function visit(directory){for(const entry of await readdir(new URL(directory+'/',root),{withFileTypes:true})){const path=directory+'/'+entry.name;if(entry.isDirectory())await visit(path);else if(entry.isFile())paths.push(path);}}
 for(const directory of ['dist/vendor/photo-scene-ocr','dist/vendor/photo-webp'])await visit(directory);
 for(const path of paths){const plan=selected(path);assert.equal(classifyPath(path).kind,'selected',path);assert.deepEqual(plan.jobs,['static-checks','browser-tests'],path);assert.deepEqual(plan.browserGroups,['workspace','onboarding',...OCR_BROWSER_GROUP_IDS],path);assert.equal(plan.backendMode,'none',path);}
 assert.deepEqual(selected('tests/property-photo-processing-core.test.mjs').jobs,['static-checks']);
 assert.deepEqual(selected('tests/property-photo-processing-browser.test.mjs').browserGroups,[...OCR_BROWSER_GROUP_IDS]);
 assert.deepEqual(selected('tests/property-photo-ocr-cases.mjs').jobs,['static-checks','browser-tests']);
 assert.deepEqual(selected('tests/property-photo-ocr-cases.mjs').browserGroups,[...OCR_BROWSER_GROUP_IDS]);
 const workflow=await readFile(new URL('.github/workflows/ci.yml',root),'utf8');assert.match(workflow,/node(?: --test)? tests\/property-photo-processing-core\.test\.mjs/,'The classified core regression must actually run in static checks');
 for(const path of ['dist/vendor/photo-scene-ocr/unreviewed.js','dist/vendor/photo-webp/codec/enc/unreviewed.wasm']){assert.equal(classifyPath(path).kind,'unknown');fullCoverage(selected(path));}
});

test('duplicate detection and edit restrictions explicitly retain backend and database coverage', () => {
  for (const path of ['backend/Otthonra.Api/PropertyImageFingerprint.cs',
    'backend/Otthonra.Api/PropertyDuplicates.cs', 'backend/Otthonra.Api/PropertyParameterEdits.cs']) {
    assert.deepEqual(classifyPath(path), {kind: 'full'}, path);
    fullCoverage(selected(path));
  }
  for (const path of ['backend/Otthonra.Tests/PropertyImageFingerprintTests.cs',
    'backend/Otthonra.Tests/PropertyParameterEditsTests.cs', 'backend/Otthonra.Tests/PropertyDuplicateTests.cs',
    'backend/property-duplicates-smoke.mjs']) {
    assert.equal(classifyPath(path).kind, 'selected', path);
    assert.deepEqual(selected(path).jobs, ['build-and-test'], path);
    assert.deepEqual(selected(path).browserGroups, [], path);
  }
  assert.deepEqual(selected('docs/PROPERTY-DUPLICATES.md').jobs, ['static-checks']);
});

test('shared contracts, backend, catalogues, generators and configuration fail closed', () => {
  for (const path of [
    'dist/data/settlements.json', 'dist/data/map/index.json', 'dist/data/map/town-deleted.json',
    'backend/Otthonra.Api/Program.cs', 'backend/Otthonra.Tests/Otthonra.Tests.csproj',
    'backend/Otthonra.Api/Data/test-fixtures.json', 'backend/fixtures/matching-ranking-cases.json',
    'scripts/build-neighborhood-map.py', 'scripts/import-streets.py', 'scripts/gcp/export-demo-data.mjs',
    'scripts/dev.mjs', 'data/streets/source.json.gz',
    'dist/runtime-config.js', 'dist/index.html', 'global.json', 'NuGet.Config',
    'docker-compose.yml', '.devcontainer/devcontainer.json', 'firebase.json'
  ]) fullCoverage(selected(path));
});

test('all reviewed browser implementations stay in their layer including the HTTP adapter and generated browser data', () => {
  for (const path of [
    'dist/model.js', 'dist/api.js', 'dist/matching.js', 'dist/onboarding.js',
    'dist/locations.js', 'dist/attributes.js', 'dist/land-attributes.js', 'dist/accounts.js', 'dist/public-profile.js',
    'dist/contact-policy.js', 'dist/energy-rating.js', 'dist/feedback.js',
    'dist/phone-number.js', 'dist/user-names.js',
    'dist/locations-data.js', 'dist/regions-data.js', 'dist/agglomerations-data.js',
    'dist/neighborhoods-data.js', 'dist/neighborhood-demo-points.js', 'dist/street-demo-data.js'
  ]) {
    const plan = selected(path);
    assert.equal(plan.mode, 'selected', path);
    assert.deepEqual(plan.jobs, ['static-checks', 'browser-tests'], path);
    assert.deepEqual(plan.browserGroups, [...UI_BROWSER_GROUP_IDS], path);
  }
});

test('every CI workflow and policy change forces full validation', () => {
  for (const path of [
    '.github/workflows/ci.yml', '.github/workflows/deploy-dev.yml', '.github/workflows/new.yml',
    '.github/actions/ci-node/action.yml', 'scripts/ci/select-tests.mjs',
    'scripts/ci/browser-runner.mjs', 'scripts/ci/reuse-validation.mjs',
    'scripts/ci/checkout-patterns.txt', 'tests/ci-test-selection.test.mjs',
    'tests/ci-workflow.test.mjs', 'tests/ci-reuse-validation.test.mjs'
  ]) fullCoverage(selected(path));
});

test('test-only changes select each actual owner, including dual-use offline suites', () => {
  assert.deepEqual(selected('tests/neighborhood-map-browser.test.mjs').jobs, ['browser-tests']);
  assert.deepEqual(selected('tests/neighborhood-map-browser.test.mjs').browserGroups, ['map']);
  assert.deepEqual(selected('tests/model.test.mjs').jobs, ['static-checks']);
  assert.deepEqual(selected('tests/street-search-browser.test.mjs').jobs, ['static-checks', 'browser-tests']);
  assert.deepEqual(selected('tests/street-search-browser.test.mjs').browserGroups, ['locations']);
  assert.deepEqual(selected('tests/gcp-deployment.test.mjs').jobs, ['static-checks']);
  assert.deepEqual(selected('tests/hosted-browser.test.mjs').jobs, ['onboarding-integration']);
  assert.deepEqual(selected('tests/feedback-scenario-browser.test.mjs').jobs, ['onboarding-integration']);
  assert.deepEqual(selected('backend/seed-smoke.mjs').jobs, ['seed-importer']);
  assert.deepEqual(selected('backend/Otthonra.Tests/MatchingTests.cs').jobs, ['build-and-test']);
  assert.deepEqual(selected('backend/Otthonra.Tests/LegacyStreetCatalogReference.cs').jobs, ['build-and-test']);
  assert.deepEqual(selected('backend/street-store-smoke.py').jobs, ['postal-street-integration', 'build-and-test']);
  assert.deepEqual(selected('backend/onboarding-store.py').jobs, ['onboarding-integration', 'build-and-test']);
});

test('decision lifecycle and discovery alert tests select only their .NET and MySQL owner', () => {
  const paths=['backend/Otthonra.Tests/DecisionLifecycleTests.cs','backend/Otthonra.Tests/DiscoveryAlertsTests.cs'];
  for(const path of paths){
    assert.equal(classifyPath(path).kind,'selected',path);
    assert.deepEqual(TEST_OWNERS[path].jobs,['build-and-test'],path);
    assert.deepEqual(TEST_OWNERS[path].browserGroups,[],path);
    const plan=selected(path);assert.equal(plan.mode,'selected');assert.deepEqual(plan.jobs,['build-and-test']);assert.deepEqual(plan.browserGroups,[]);
  }
  assert.deepEqual(selected(...paths).jobs,['build-and-test']);
  assert.deepEqual(selected(...paths).browserGroups,[]);
  for(const path of ['backend/Otthonra.Api/DecisionLifecycle.cs','backend/Otthonra.Api/DiscoveryAlerts.cs']){
    assert.equal(classifyPath(path).kind,'full',path);
    fullCoverage(selected(path));
  }
});

test('shared test helpers retain all consumers including actual hosted browsers', () => {
  for (const path of ['tests/editor-browser-helpers.mjs', 'tests/map-browser-network.mjs']) {
    const plan = selected(path);
    assert.equal(plan.mode, 'selected');
    assert.deepEqual(plan.jobs, ['static-checks', 'browser-tests', 'onboarding-integration']);
    assert.deepEqual(plan.browserGroups, [...UI_BROWSER_GROUP_IDS]);
  }
  assert.deepEqual(selected('backend/smoke-address.mjs').jobs,
    ['postal-street-integration', 'onboarding-integration', 'build-and-test']);
  assert.deepEqual(selected('backend/smoke-privacy.mjs').jobs, ['static-checks', 'build-and-test']);
});

test('unions include both rename paths and preserve deleted-path dependencies', () => {
  // The diff collector supplies old and new names; an unreviewed destination
  // cannot inherit the narrower ownership of the previous name.
  fullCoverage(selected('dist/location-map.css', 'dist/new-map.css'));
  const plan = selected('tests/neighborhood-map-browser.test.mjs', 'tests/hosted-browser.test.mjs');
  assert.deepEqual(plan.jobs, ['browser-tests', 'onboarding-integration']);
  assert.deepEqual(plan.browserGroups, ['map']);
  fullCoverage(selected('backend/Otthonra.Api/DeletedController.cs'));
});

test('unknown paths, missing paths, invalid paths and truncated lists require full coverage', () => {
  for (const paths of [undefined, null, [], Array(1), {}, 'dist/location-map.css', [null], [1],
    ['/dist/location-map.css'], ['./dist/location-map.css'], ['dist/../README.md'],
    ['dist//location-map.css'], ['dist\\location-map.css'], ['dist/location-map.css\nREADME.md'],
    ['README.md\0'], [''], ['constructor'], ['toString'], ['__proto__'],
    ['x'.repeat(4097)], ['tests/new-browser.test.mjs'], ['backend/Otthonra.Tests/NewTest.cs'], ['docs/new.json'],
    Array(MAX_CHANGED_PATHS + 1).fill('README.md')]) fullCoverage(selectTests({paths}));
  for (const options of [null, [], false, {paths: ['README.md'], complete: false},
    {paths: ['README.md'], complete: 'true'}, {paths: ['README.md'], truncated: true},
    {paths: ['README.md'], truncated: 'false'}, {paths: ['README.md'], forceFull: 'false'}]) {
    fullCoverage(selectTests(options));
  }
});

test('manual full requests retain all jobs and bound their explanation', () => {
  const plan = selectTests({paths: ['dist/location-map.css'], forceFull: true, reason: 'Manual full validation.'});
  fullCoverage(plan);
  assert.equal(plan.reason, 'Manual full validation.');
  for (const reason of ['x'.repeat(181), 'untrusted\nmessage', {}, '']) {
    const value = selectTests({forceFull: true, reason});
    fullCoverage(value);
    assert.ok(value.reason.length <= 180 && !/[\x00-\x1f\x7f]/.test(value.reason));
  }
});

test('plans have deterministic bounded whitelists and independent mutable results', () => {
  const paths = ['tests/hosted-browser.test.mjs', 'dist/public-listings.css', 'dist/location-map.css'];
  const plan = selected(...paths);
  assert.deepEqual(plan, selected(...paths.toReversed(), paths[0]));
  assert.ok(plan.jobs.every(job => CI_JOB_IDS.includes(job)));
  assert.ok(plan.browserGroups.every(group => BROWSER_GROUP_IDS.includes(group)));
  assert.ok(!plan.jobs.includes('guided-forms-and-discovery'));
  plan.jobs.push('untrusted'); plan.browserGroups.length = 0;
  assert.deepEqual(selected(...paths).browserGroups, ['map', 'workspace', 'onboarding']);
  assert.ok(!selected(...paths).jobs.includes('untrusted'));
});

test('active frontend and test files have reviewed ownership instead of silently taking full fallback', async () => {
  const paths = [];
  async function visit(directory) {
    for (const entry of await readdir(new URL(directory+'/', root), {withFileTypes: true})) {
      const path=directory+'/'+entry.name;
      if (entry.isDirectory() && !['dist/assets','dist/data','dist/vendor'].includes(path) && !['bin','obj'].includes(entry.name)) await visit(path);
      else if (entry.isFile() && /\.(?:js|mjs|css|html|py|cs)$/.test(entry.name)) paths.push(path);
      assert.ok(paths.length <= MAX_CHANGED_PATHS, 'The reviewed source inventory must stay bounded');
    }
  }
  for (const directory of ['dist', 'tests', 'backend/Otthonra.Tests']) await visit(directory);
  const missing = paths.filter(path => classifyPath(path).kind === 'unknown');
  assert.deepEqual(missing, [], 'New or renamed frontend/test files need an explicit CI classification in the same PR: '+missing.join(', '));
  const declared = [...Object.keys(TEST_OWNERS), ...Object.keys(SOURCE_OWNERS), ...FULL_VALIDATION_PATHS];
  assert.equal(new Set(declared).size, declared.length, 'A path must have exactly one reviewed owner');
  for (const path of declared) await access(new URL(path, root));
  for (const path of ['dist/unclassified-new-control.js', 'tests/unclassified-new-test.test.mjs']) {
    assert.equal(classifyPath(path).kind, 'unknown', 'A new filename cannot inherit a narrower plan by extension');
    const plan = selected(path);fullCoverage(plan);
    assert.ok(plan.reason.includes(path), 'The CI plan must identify the missing classification');
  }
  assert.equal(classifyPath('dist/runtime-config.js').kind, 'full', 'Reviewed hosting configuration stays distinct from a missing classification');
});

test('browser inventory preserves every existing case exactly once and owns its exact group', async () => {
  assert.deepEqual(Object.keys(BROWSER_GROUPS).sort(), [...BROWSER_GROUP_IDS].sort());
  const files = Object.values(BROWSER_GROUPS).flat(),processing='tests/property-photo-processing-browser.test.mjs';
  assert.deepEqual([...new Set(files)].sort(), [...expectedBrowsers].sort());
  assert.equal(files.length,expectedBrowsers.length+1,'Only the two explicit OCR executions may share a file');
  for(const file of expectedBrowsers)assert.equal(files.filter(path=>path===file).length,file===processing?2:1,file);
  assert.deepEqual(BROWSER_GROUPS.map, ['tests/neighborhood-map-browser.test.mjs']);
  for (const [group, paths] of Object.entries(BROWSER_GROUPS)) {
    for (const path of paths) {
      await access(new URL(path, root));
      assert.deepEqual(selected(path).browserGroups, path===processing?[...OCR_BROWSER_GROUP_IDS]:[group], path);
    }
  }
});

test('the actual workflow and transitive local test imports retain every job owner', async () => {
  const workflow = await readFile(new URL('.github/workflows/ci.yml', root), 'utf8');
  const executions = [];
  let inJobs = false, job;
  for (const line of workflow.split('\n')) {
    if (line === 'jobs:') inJobs = true;
    if (!inJobs) continue;
    const foundJob = /^  ([a-z][a-z0-9-]*):$/.exec(line);
    if (foundJob) job = foundJob[1];
    for (const match of line.matchAll(/(?:node|python3)\s+((?:tests|backend)\/[\w./-]+\.(?:mjs|py))\b/g)) {
      executions.push({path: match[1], job});
    }
  }
  assert.ok(executions.length > 50, 'The workflow inventory must discover the real commands.');
  for (const [group, paths] of Object.entries(BROWSER_GROUPS)) {
    for (const path of paths) executions.push({path, job: 'browser-tests', group});
  }
  const visited = new Set();
  async function check({path, job, group}) {
    const key = `${path}:${job}:${group ?? ''}`;
    if (visited.has(key)) return;
    visited.add(key);
    const source = await readFile(new URL(path, root), 'utf8');
    const plan = selected(path);
    const classification = classifyPath(path);
    assert.notEqual(classification.kind, 'unknown', `${path} needs explicit CI ownership; a full fallback must not hide an omission`);
    if (classification.kind === 'full') {
      assert.equal(path, 'tests/map-label-visibility.test.py', 'Only the explicitly full-run generator check may be a full-owned executed test');
      assert.ok(workflow.includes("if: fromJSON(needs.plan.outputs.selection).mode == 'full'"), 'The map generator regression remains full-run only');
    } else if (classification.kind !== 'policy') assert.equal(plan.mode, 'selected', path);
    assert.ok(plan.jobs.includes(job), `${path} must retain ${job}`);
    if (group) assert.ok(plan.browserGroups.includes(group), `${path} must retain ${group}`);
    for (const match of source.matchAll(/(?:from\s*|import\s*\()\s*['"](\.[^'"]+\.mjs)['"]/g)) {
      const imported = posix.normalize(posix.join(posix.dirname(path), match[1]));
      if (imported.startsWith('tests/') || imported.startsWith('backend/')) {
        await check({path: imported, job, group});
      }
    }
  }
  for (const execution of executions) await check(execution);
  for (const path of Object.keys(TEST_OWNERS)) await access(new URL(path, root));
});
