import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile,mkdir,mkdtemp,writeFile,rm,access,readdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {BROWSER_GROUPS,BROWSER_GROUP_ARGUMENTS} from '../scripts/ci/browser-runner.mjs';
import {FULL_SELECTION,normalizeSelection,REQUIRED_JOBS,REQUIRED_JOB_NAMES,readCheckoutIdentity,makeValidationReceipt,receiptArtifactName} from '../scripts/ci/reuse-validation.mjs';

const root=new URL('../',import.meta.url),workflowText=await readFile(new URL('.github/workflows/ci.yml',root),'utf8');
const require=createRequire(import.meta.url);
let parseYaml;
try {parseYaml=require('../.local/ci-tools/node_modules/yaml').parse;}
catch {
 // The CI installs pinned yaml@2.8.2. Local managed workspaces may instead use
 // their supplied PyYAML; BaseLoader preserves GitHub's literal `on` key.
 parseYaml=value=>JSON.parse(execFileSync('python3',['-c','import base64,json,sys,yaml; print(json.dumps(yaml.load(base64.b64decode(sys.argv[1]).decode(), Loader=yaml.BaseLoader)))',Buffer.from(value).toString('base64')],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:5000}));
}
const workflow=parseYaml(workflowText),jobs=workflow.jobs;
const runText=job=>(job.steps||[]).map(step=>step.run||'').join('\n');
const scriptFor=id=>jobs[id].steps.find(step=>step.uses==='actions/github-script@v7').with.script;
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
// Evaluate the small GitHub expression subset used by the shared backend job,
// so assertions exercise the actual conditional service, names and step gates.
function backendExpression(expression,backendMode,{failed=false}={}){
 const body=expression.replaceAll('needs.plan.outputs.backend_mode','backendMode').replaceAll('matrix.mysql','mysql');
 return new Function('backendMode','mysql','format','failure','always',`return (${body});`)(backendMode,'8.4',
  (pattern,value)=>pattern.replace('{0}',value),()=>failed,()=>true);
}
function backendValue(value,backendMode){
 return typeof value==='string'?value.replace(/\$\{\{\s*([\s\S]*?)\s*\}\}/g,(_,expression)=>String(backendExpression(expression,backendMode))):value;
}
const browserFiles=[
 'tests/browser.test.mjs','tests/street-search-browser.test.mjs','tests/attributes-browser.test.mjs',
 'tests/areas-browser.test.mjs','tests/neighborhood-search-browser.test.mjs','tests/neighborhood-map-browser.test.mjs',
 'tests/wizard-dock-browser.test.mjs','tests/seller-form-browser.test.mjs','tests/broker-browser.test.mjs',
 'tests/interaction-browser.test.mjs','tests/connection-requests-browser.test.mjs','tests/matching-browser.test.mjs','tests/seller-feedback-browser.test.mjs','tests/conversation-layout-browser.test.mjs','tests/property-photo-browser.test.mjs','tests/property-photo-processing-browser.test.mjs',
 'tests/onboarding-browser.test.mjs','tests/landing-refund-browser.test.mjs','tests/tab-resume-browser.test.mjs',
 'tests/activity-notifications-browser.test.mjs','tests/public-listings-browser.test.mjs'
];

test('CI validates every PR and manual run without duplicate feature-branch push jobs',()=>{
 assert.deepEqual(workflow.on.push.branches,['main','codex/google-cloud-test']);
 assert.ok(Object.hasOwn(workflow.on,'pull_request')&&Object.hasOwn(workflow.on,'workflow_dispatch'));
 assert.ok(!Object.hasOwn(workflow.on,'pull_request_target'));
 for(const event of Object.values(workflow.on))if(event&&typeof event==='object')assert.ok(!event.paths&&!event['paths-ignore'],'Changed-path heuristics must not drop tests');
 assert.equal(workflow.permissions.contents,'read');assert.equal(workflow.permissions.actions,'read');
 assert.ok(Object.values(workflow.permissions).every(value=>value==='read'));
});

test('every selected group runs unless the verified plan explicitly reuses an identical tree',()=>{
 assert.deepEqual(Object.keys(jobs).sort(),['plan',...REQUIRED_JOBS,'ci-validation'].sort());
 for(const name of REQUIRED_JOBS.filter(name=>name!=='guided-forms-and-discovery')){
  assert.equal(jobs[name].needs,'plan',name);
  assert.equal(jobs[name].if,`needs.plan.outputs.reuse != 'true' && contains(fromJSON(needs.plan.outputs.selected_jobs || '[]'), '${name}')`,name);
 }
 assert.equal(jobs['guided-forms-and-discovery'].name,'Guided forms and discovery controls');
 assert.equal(jobs['guided-forms-and-discovery'].if,'always()');
 assert.deepEqual(jobs['guided-forms-and-discovery'].needs,['plan','browser-tests']);
 assert.equal(jobs['ci-validation'].if,'always()');
 assert.deepEqual(jobs['ci-validation'].needs,['plan',...REQUIRED_JOBS]);
 for(const name of ['selection','selected_jobs','browser_groups','backend_mode'])assert.equal(jobs.plan.outputs[name],`\${{ steps.plan.outputs.${name} }}`);
 assert.equal(String(workflow.on.workflow_dispatch.inputs.full_suite.default),'false');
 assert.match(scriptFor('plan'),/await planTestSelection\(\{github, context, identity\}\)/);
 assert.match(scriptFor('plan'),/normalizeSelection\(planned\.selection\)/);
});

test('UI groups and two explicit OCR shards retain every suite and leave hosted flows on MySQL 8.4',async()=>{
 assert.deepEqual(Object.keys(BROWSER_GROUPS),['map','locations','workspace','onboarding','photo-ocr-1','photo-ocr-2']);
 assert.deepEqual(BROWSER_GROUPS.map,['tests/neighborhood-map-browser.test.mjs']);
 assert.equal(jobs['browser-tests'].strategy.matrix.group,`\${{ fromJSON(needs.plan.outputs.browser_groups || '["map"]') }}`);
 const files=Object.values(BROWSER_GROUPS).flat();
 assert.equal(files.length,browserFiles.length+1);assert.deepEqual([...new Set(files)].toSorted(),browserFiles.toSorted());
 const processing='tests/property-photo-processing-browser.test.mjs';
 for(const file of browserFiles)assert.equal(files.filter(path=>path===file).length,file===processing?2:1,file);
 assert.ok(!BROWSER_GROUPS.workspace.includes(processing));
 assert.deepEqual(BROWSER_GROUP_ARGUMENTS,{'photo-ocr-1':['--ocr-shard=1'],'photo-ocr-2':['--ocr-shard=2']});
 assert.equal(Number(jobs['browser-tests']['timeout-minutes']),8,'Sharding must not raise every browser timeout');
 assert.match(jobs['browser-tests'].steps.find(step=>step.uses==='actions/upload-artifact@v4').with.path,/static-photo-ocr-\*-report\.json/);
 for(const file of files)await access(new URL(file,root));
 const main=runText(jobs['build-and-test']),hosted=runText(jobs['onboarding-integration']);
 for(const file of files)assert.ok(!main.includes(`node ${file} `),file+' must not be repeated in a database matrix');
 for(const file of ['tests/hosted-browser.test.mjs','tests/feedback-scenario-browser.test.mjs']){
  assert.match(hosted,new RegExp('node '+file.replaceAll('.','\\.')+' http://127\\.0\\.0\\.1:3000'));
  assert.ok(!main.includes(file),'The native schema and ranking job must not own '+file);
  assert.ok(!files.includes(file));
 }
 assert.deepEqual(jobs['build-and-test'].strategy.matrix.mysql,['8.4']);
 assert.equal(backendValue(jobs['build-and-test'].name,'integration'),'Build and test (MySQL 8.4)');
});

test('real UI flows run once in the scoped integration job with their current API and prepared feedback fixtures',()=>{
 const job=jobs['onboarding-integration'],steps=job.steps;
 assert.equal(job.name,'Hosted UI and onboarding API integration');
 assert.equal(job.env.ASPNETCORE_ENVIRONMENT,'Production');assert.equal(job.env.Deployment__Environment,'test');
 assert.equal(String(job.env.Database__SeedDemo),'false');assert.equal(String(job.env.Database__SeedTestFixtures),'false');
 assert.equal(String(job.env.Credits__EnableDemoTopup),'true');
 const browserJobs=Object.entries(jobs).filter(([,value])=>value.steps?.some(step=>step.uses==='./.github/actions/ci-node'&&String(step.with?.browser)==='true')).map(([id])=>id).sort();
 assert.deepEqual(browserJobs,['browser-tests','onboarding-integration']);
 const hostedFiles=['tests/hosted-browser.test.mjs','tests/feedback-scenario-browser.test.mjs'];
 for(const file of hostedFiles){
  const executions=Object.entries(jobs).flatMap(([id,value])=>(value.steps||[]).flatMap(step=>(step.run||'').split('\n').filter(line=>line.trim()===`node ${file} http://127.0.0.1:3000`).map(()=>id)));
  assert.deepEqual(executions,['onboarding-integration'],file+' must keep exactly one real API browser execution');
 }
 const index=file=>steps.findIndex(step=>step.run?.includes(`node ${file} `));
 const hostedIndex=index(hostedFiles[0]),feedbackIndex=index(hostedFiles[1]);
 const legacyIndex=steps.findIndex(step=>step.run?.includes('backend/activity-notifications-store.py')&&step.run.includes('--prepare-upgrade'));
 assert.ok(legacyIndex>=0&&legacyIndex<hostedIndex&&hostedIndex<feedbackIndex,'Finish existing API/store/upgrade proofs before hosted UI and fixture reset');
 assert.match(steps[legacyIndex].run,/node scripts\/dev\.mjs --restart\s+node backend\/activity-notifications-smoke\.mjs http:\/\/127\.0\.0\.1:3000 --verify\s+python3 backend\/activity-notifications-store\.py/);
 assert.match(steps[hostedIndex].run,/node scripts\/dev\.mjs --restart\s+node tests\/hosted-browser\.test\.mjs http:\/\/127\.0\.0\.1:3000/,'Reset only the authentication limiter window after the added lifecycle API probes, before the hosted browser suite');
 assert.doesNotMatch(steps[hostedIndex].run,/SeedTestFixtures=true|K_REVISION=/,'Hosted registration must retain the ordinary unseeded test environment');
 assert.match(steps[feedbackIndex].run,/node scripts\/dev\.mjs --stop\s+Database__SeedTestFixtures=true K_REVISION=ci-ui-fixtures node scripts\/dev\.mjs --background\s+node tests\/feedback-scenario-browser\.test\.mjs/);
 const screenshots=steps.find(step=>step.uses==='actions/upload-artifact@v4');
 assert.equal(screenshots.if,'failure()');
 for(const prefix of ['onboarding','hosted','feedback-scenario'])assert.ok(screenshots.with.path.includes(`/screenshots/${prefix}-*.png`),prefix);
 const cleanup=steps.find(step=>step.name==='Stop onboarding integration supervisor');assert.equal(cleanup.if,'always()');
 // Keep the original combined startup budget plus one scoped restart that
 // isolates hosted authentication from the added lifecycle API probes.
 const apiStarts=id=>runText(jobs[id]).split('\n').filter(line=>!line.trim().startsWith('#')&&/\bnode scripts\/dev\.mjs --(?:background|restart)\b/.test(line)).length;
 assert.equal(apiStarts('onboarding-integration'),6);assert.equal(apiStarts('build-and-test'),29);
 assert.equal(apiStarts('onboarding-integration')+apiStarts('build-and-test'),35,'Only one authentication-window restart may extend the original combined startup budget');
});

test('offline Node contracts run exactly once under static checks, without an API build dependency',()=>{
 const commands=runText(jobs['static-checks']).split('\n').map(line=>line.trim()).filter(line=>/^node(?: --test)? tests\/[^\s]+\.mjs(?:\s|$)/.test(line));
 assert.ok(commands.includes('node tests/onboarding.test.mjs'));assert.ok(commands.includes('node tests/gcp-deployment.test.mjs'));
 assert.ok(commands.includes('node --test tests/property-photo-processing-core.test.mjs'));
 assert.equal(new Set(commands).size,commands.length,'The static suite must not repeat its own offline contracts');
 for(const command of commands){
  const owners=Object.entries(jobs).flatMap(([id,job])=>runText(job).split('\n').filter(line=>line.trim()===command).map(()=>id));
  assert.deepEqual(owners,['static-checks'],command+' must not be repeated inside a MySQL job');
 }
 assert.match(runText(jobs['onboarding-integration']),/dotnet build backend\/Otthonra.Api\/Otthonra.Api.csproj --no-restore/);
 assert.doesNotMatch(runText(jobs['onboarding-integration']),/node tests\/(?:onboarding|gcp-deployment)\.test\.mjs/);
});

test('every database service has real credentials, health checks, ports and an isolated application environment',()=>{
 for(const name of ['build-and-test','postal-street-integration','onboarding-integration','seed-importer']){
  const job=jobs[name],mysql=job.services.mysql;
  assert.equal(mysql.env.MYSQL_DATABASE,'otthonra_ci',name);assert.equal(mysql.env.MYSQL_USER,'otthonra');
  assert.equal(mysql.env.MYSQL_PASSWORD,'ci-only-password');assert.equal(mysql.env.MYSQL_ROOT_PASSWORD,'ci-only-root-password');
  assert.deepEqual(mysql.ports,['3306:3306']);assert.match(mysql.options,/--health-cmd=.*SELECT 1/);
  assert.match(backendValue(job.env.ConnectionStrings__MySql,'integration'),/^Server=127\.0\.0\.1;Port=3306;Database=otthonra_ci;User=otthonra;/);
  assert.equal(backendValue(String(job.env.Database__Initialize),'integration'),'true');
  if(job.strategy?.matrix?.mysql){
   assert.deepEqual(job.strategy.matrix.mysql,['8.4'],name);
   assert.equal(backendValue(mysql.image,'integration'),'mysql:8.4',name);
  }else assert.equal(mysql.image,'mysql:8.4',name);
 }
 const importer=jobs['seed-importer'];
 assert.deepEqual(importer.strategy.matrix.mysql,['8.4']);
 assert.equal(importer.name,'Test data importer (MySQL ${{ matrix.mysql }})');
 assert.equal(importer.env.ASPNETCORE_ENVIRONMENT,'Production');assert.equal(importer.env.Deployment__Environment,'test');
 assert.equal(String(importer.env.Database__SeedDemo),'false');assert.equal(String(importer.env.Database__SeedTestFixtures),'false');
 assert.equal(String(importer.env.Geocoding__EnableTestGeocoder),'true');
 assert.match(runText(importer),/node backend\/seed-smoke\.mjs http:\/\/127\.0\.0\.1:3000/);
 assert.ok(!runText(jobs['build-and-test']).includes('backend/seed-smoke.mjs'),'The paced importer must run independently, not twice');
});

test('email backend unit mode runs one compilation without a MySQL service, API startup, capture or browser setup',()=>{
 const job=jobs['build-and-test'],steps=job.steps;
 assert.equal(backendValue(job.name,'unit'),'Backend unit tests (no MySQL)');
 assert.equal(backendValue(job.services.mysql.image,'unit'),'','GitHub must receive an empty image so no database container is started');
 assert.equal(backendValue(job.services.mysql.image,'integration'),'mysql:8.4');
 for(const field of ['ConnectionStrings__MySql','OTTHONRA_TEST_MYSQL_CACHING_SHA2','OTTHONRA_TEST_MYSQL_USER','OTTHONRA_TEST_MYSQL_PASSWORD'])
  assert.equal(backendValue(job.env[field],'unit'),'',field+' must be unavailable to a unit-only run');
 assert.equal(backendValue(job.env.Database__Initialize,'unit'),'false');
 const selected=mode=>steps.filter(step=>!step.if||backendExpression(step.if,mode));
 const unit=selected('unit');
 assert.deepEqual(unit.map(step=>step.name||step.uses),[
  'actions/checkout@v4','./.github/actions/ci-dotnet','Restore and build .NET',
  'Run API unit tests without database configuration','Verify disjoint API unit and database test results','actions/upload-artifact@v4'
 ]);
 const unitCommands=unit.map(step=>step.run||'').join('\n');
 assert.equal((unitCommands.match(/\bdotnet build\b/g)||[]).length,1);
 assert.equal((unitCommands.match(/\bdotnet test\b/g)||[]).length,1);
 assert.match(unitCommands,/--filter "Layer!=Database"/);
 assert.doesNotMatch(unitCommands,/Layer=Database|\bdocker\b|\bnode\b|scripts\/dev\.mjs|setup-email-capture|playwright/);
 for(const step of steps.filter(step=>!unit.includes(step)))assert.ok(step.if?.includes("needs.plan.outputs.backend_mode == 'integration'"),step.name||step.uses);
 const integrationBuilds=selected('integration').filter(step=>step.run?.includes('dotnet build '));
 assert.equal(integrationBuilds.length,1,'All API and database facts reuse the same compiled test assembly');
 assert.equal(integrationBuilds.filter(step=>step.run.includes('dotnet build backend/Otthonra.Tests/')).length,1);
 assert.doesNotMatch(runText(job),/Otthonra\.PhotoBench|manual photo OCR benchmark/);
 assert.equal(selected('integration').filter(step=>step.run?.includes('dotnet test ')).length,2);
 const result=unit.find(step=>step.uses==='actions/upload-artifact@v4');
 assert.equal(backendValue(result.with.name,'unit'),'dotnet-test-results-unit');
 assert.equal(backendValue(result.with.name,'integration'),'dotnet-test-results-mysql-8.4');
 for(const step of steps.filter(step=>step.if?.includes('failure()')||step.if?.includes('always()')&&step!==result))
  assert.equal(Boolean(backendExpression(step.if,'unit',{failed:true})),false,'Unit-only failure cannot start integration cleanup or screenshot collection');
});

test('backend matrices retain actual authentication, schema upgrades, matching, refunds and fixture lifecycle cases',()=>{
 const main=runText(jobs['build-and-test']);
 assert.equal(backendValue(jobs['build-and-test'].env.OTTHONRA_TEST_MYSQL_CACHING_SHA2,'integration'),'true');
 for(const required of ['IDENTIFIED WITH caching_sha2_password','dotnet test backend/Otthonra.Tests/Otthonra.Tests.csproj',
  'node tests/development-smoke.mjs','node backend/smoke.mjs','node backend/neighborhood-smoke.mjs',
  'node backend/matching-smoke.mjs','node backend/seller-feedback-smoke.mjs','backend/fixtures/previous-schema.sql',
  'node backend/upgrade-smoke.mjs','node backend/attributes-smoke.mjs','node backend/areas-smoke.mjs',
  'node backend/seller-form-smoke.mjs','node backend/broker-smoke.mjs','node backend/interaction-smoke.mjs',
  'node backend/landing-refund-smoke.mjs','node backend/landing-selection-smoke.mjs',
  'node backend/deployment-smoke.mjs','node backend/startup-seed-smoke.mjs'])assert.ok(main.includes(required),required);
 for(const mode of ['--initial','--preserved','--reset','--production'])assert.ok(main.includes('startup-seed-smoke.mjs http://127.0.0.1:3000 '+mode),mode);
 assert.ok(main.includes('K_REVISION=ci-fixtures-a')&&main.includes('K_REVISION=ci-fixtures-b'));
 assert.ok(main.indexOf('backend/fixtures/previous-schema.sql')<main.indexOf('backend/upgrade-smoke.mjs'));
 for(const file of ['tests/development-smoke.mjs','backend/neighborhood-smoke.mjs','backend/matching-smoke.mjs',
  'backend/seller-feedback-smoke.mjs','backend/upgrade-smoke.mjs','backend/attributes-smoke.mjs','backend/areas-smoke.mjs',
  'backend/seller-form-smoke.mjs','backend/broker-smoke.mjs','backend/interaction-smoke.mjs',
  'backend/landing-refund-smoke.mjs','backend/landing-selection-smoke.mjs','backend/deployment-init-smoke.mjs']){
  const owners=Object.entries(jobs).filter(([,value])=>runText(value).includes(`node ${file}`)).map(([id])=>id);
  assert.deepEqual(owners,['build-and-test'],file+' must retain one native backend owner, including all of its existing modes/restarts');
 }
});

test('API unit and real database facts use complementary filters on the existing build without leaking database configuration',async()=>{
 const steps=jobs['build-and-test'].steps;
 const unit=steps.find(step=>step.name==='Run API unit tests without database configuration');
 const database=steps.find(step=>step.name==='Run database-dependent .NET tests on MySQL');
 const proof=steps.find(step=>step.name==='Verify disjoint API unit and database test results');
 assert.ok(unit&&database&&proof);
 const unitCommand='env -u ConnectionStrings__MySql -u OTTHONRA_TEST_MYSQL_CACHING_SHA2 -u OTTHONRA_TEST_MYSQL_USER -u OTTHONRA_TEST_MYSQL_PASSWORD dotnet test backend/Otthonra.Tests/Otthonra.Tests.csproj --configuration Release --no-build --filter "Layer!=Database" --logger "trx;LogFileName=api-unit-tests.trx"';
 assert.equal(unit.run.trim(),unitCommand);
 assert.match(database.run,/dotnet test backend\/Otthonra.Tests\/Otthonra.Tests.csproj --configuration Release --no-build --filter "Layer=Database" --logger "trx;LogFileName=database-tests.trx"/);
 assert.match(database.run,/The database tests must be enabled rather than skipped/);
 assert.ok(steps.indexOf(unit)<steps.indexOf(database)&&steps.indexOf(database)<steps.indexOf(proof));
 assert.equal((runText(jobs['build-and-test']).match(/\bdotnet test backend\/Otthonra.Tests\/Otthonra.Tests.csproj/g)||[]).length,2,'Each case belongs to one of two complementary executions without another build');
 const facts=[];
 for(const entry of await readdir(new URL('backend/Otthonra.Tests/',root),{withFileTypes:true})){
  if(!entry.isFile()||!entry.name.endsWith('.cs'))continue;
  const source=await readFile(new URL('backend/Otthonra.Tests/'+entry.name,root),'utf8');
  for(const match of source.matchAll(/\[MySqlCachingSha2Fact\]([\s\S]*?)public async Task (\w+)\(/g)){
   assert.match(match[1],/\[Trait\("Layer", "Database"\)\]/,entry.name+' must classify every real MySQL fact');
   facts.push(match[2]);
  }
 }
 assert.deepEqual(facts.sort(),[
  'DirectUploadCancellationWaitsForSignedExpiryAndGarbageRemovesLateWritesWithoutReusingReceipts',
  'FreshCachingSha2AuthenticationOverLoopbackTcpRequiresPublicKeyRetrieval',
  'MySqlCanonicalPrimaryKeysKeepKomloAndKomloDistinct',
  'PrivateDuplicateLinksAreConcurrentMonotonicPagedAndDeploymentBackfillIsResumable',
  'RealMySqlArmsOnceRunsRealLifecycleAndDiscoveryAndFencesANewerReset',
  'RealMySqlCompletionSupportsPartialRetryLostAcknowledgementAndFullPaidReplacementWithoutRenewing',
  'RealMySqlExpiresRenewsAndPurgesPaidPhotosExactlyOnce',
  'RealMySqlReservationsAuthorizeBeforePresigningAndConcurrentClaimsCannotOversubscribe',
  'RealMySqlSerializesCapacityChargesAndAssetOwnershipWhileR2UsesAnInMemoryTransport',
  'StaleEditorsRestoreTheirExplicitLocationListsWithoutResurrectingOtherEditorsLinks'
 ]);
});

test('the actual TRX partition proof rejects lost, repeated, skipped or cross-layer cases',async()=>{
 const script=jobs['build-and-test'].steps.find(step=>step.name==='Verify disjoint API unit and database test results').run.match(/python3 - <<'PY'\n([\s\S]*?)\nPY/)[1];
 const directory=await mkdtemp(join(tmpdir(),'otthonra-ci-dotnet-partition-'));
 const path=join(directory,'backend/Otthonra.Tests/TestResults');await mkdir(path,{recursive:true});
 const database=[
  'Otthonra.Tests.LocationRelationshipConcurrencyTests.StaleEditorsRestoreTheirExplicitLocationListsWithoutResurrectingOtherEditorsLinks',
  'Otthonra.Tests.CloudSqlProxyAuthenticationTests.FreshCachingSha2AuthenticationOverLoopbackTcpRequiresPublicKeyRetrieval',
  'Otthonra.Tests.MatchingGeographyTests.MySqlCanonicalPrimaryKeysKeepKomloAndKomloDistinct',
  'Otthonra.Tests.PropertyPhotosTests.RealMySqlSerializesCapacityChargesAndAssetOwnershipWhileR2UsesAnInMemoryTransport',
  'Otthonra.Tests.PropertyPhotoTermsTests.RealMySqlExpiresRenewsAndPurgesPaidPhotosExactlyOnce',
  'Otthonra.Tests.PropertyPhotoUploadConcurrencyTests.RealMySqlReservationsAuthorizeBeforePresigningAndConcurrentClaimsCannotOversubscribe',
  'Otthonra.Tests.PropertyPhotoUploadConcurrencyTests.RealMySqlCompletionSupportsPartialRetryLostAcknowledgementAndFullPaidReplacementWithoutRenewing',
  'Otthonra.Tests.PropertyPhotosTests.DirectUploadCancellationWaitsForSignedExpiryAndGarbageRemovesLateWritesWithoutReusingReceipts',
  'Otthonra.Tests.PropertyDuplicateDatabaseTests.PrivateDuplicateLinksAreConcurrentMonotonicPagedAndDeploymentBackfillIsResumable',
  'Otthonra.Tests.TestEmailScenariosTests.RealMySqlArmsOnceRunsRealLifecycleAndDiscoveryAndFencesANewerReset'
 ];
 const unit=Array.from({length:5},(_,i)=>'Otthonra.Tests.MatchingGeographyTests.PureGeography'+i);
 unit.push('Otthonra.Tests.ExampleTests.ApiBehavior');
 const xml=(names,outcome='Passed')=>`<TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010"><TestDefinitions>${names.map((name,i)=>`<UnitTest id="${i}"><TestMethod className="${name.slice(0,name.lastIndexOf('.'))}" name="${name.slice(name.lastIndexOf('.')+1)}"/></UnitTest>`).join('')}</TestDefinitions><Results>${names.map((_,i)=>`<UnitTestResult testId="${i}" outcome="${i===0?outcome:'Passed'}"/>`).join('')}</Results></TestRun>`;
 const execute=(mode='integration')=>execFileSync('python3',['-c',script],{cwd:directory,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:5000,env:{...process.env,CI_BACKEND_MODE:mode}});
 try{
  await writeFile(join(path,'api-unit-tests.trx'),xml(unit));await writeFile(join(path,'database-tests.trx'),xml(database));
  assert.match(execute(),/API unit cases: 6; database facts: 10; no overlap or skipped cases/);
  for(const rows of [database.slice(1),[...database,database[0]]]){
   await writeFile(join(path,'database-tests.trx'),xml(rows));assert.throws(execute);
  }
  await writeFile(join(path,'database-tests.trx'),xml(database,'NotExecuted'));assert.throws(execute);
  await writeFile(join(path,'database-tests.trx'),xml(database));
  for(const rows of [[...unit,database[0]],unit.slice(1),[]]){
   await writeFile(join(path,'api-unit-tests.trx'),xml(rows));assert.throws(execute);
  }
  await writeFile(join(path,'api-unit-tests.trx'),xml(unit,'NotExecuted'));assert.throws(execute);
  await writeFile(join(path,'api-unit-tests.trx'),xml(unit));
  assert.throws(()=>execute('unit'),'A unit-only execution cannot accept database test output');
  await rm(join(path,'database-tests.trx'));
  assert.match(execute('unit'),/API unit cases: 6; database facts excluded; no skipped cases/);
  assert.throws(()=>execute('none'));
  await writeFile(join(path,'api-unit-tests.trx'),xml([...unit,database[0]]));assert.throws(()=>execute('unit'));
  await writeFile(join(path,'api-unit-tests.trx'),xml(unit,'NotExecuted'));assert.throws(()=>execute('unit'));
  await writeFile(join(path,'api-unit-tests.trx'),xml([]));assert.throws(()=>execute('unit'));
 }finally{await rm(directory,{recursive:true,force:true});}
});

test('dependency caches never cache build output and receipts overwrite only their explicit safe proof file',async()=>{
 const dotnet=parseYaml(await readFile(new URL('.github/actions/ci-dotnet/action.yml',root),'utf8'));
 const node=parseYaml(await readFile(new URL('.github/actions/ci-node/action.yml',root),'utf8'));
 const nuget=dotnet.runs.steps.find(step=>step.uses==='actions/cache@v4');assert.equal(nuget.with.path,'~/.nuget/packages');
 const browser=node.runs.steps.find(step=>step.uses==='actions/cache@v4');assert.equal(browser.with.path,'~/.cache/ms-playwright');
 assert.match(runText(node.runs),/playwright@1\.56\.1/);assert.match(runText(node.runs),/playwright install --only-shell chromium/);
 const docker=jobs['container-package'].steps.find(step=>step.uses==='docker/build-push-action@v6');
 assert.equal(docker.with.file,'backend/Dockerfile');assert.equal(String(docker.with.push),'false');
 assert.match(docker.with['cache-from'],/^type=gha,/);assert.match(docker.with['cache-to'],/^type=gha,mode=max,/);
 const artifact=jobs['ci-validation'].steps.find(step=>step.uses==='actions/upload-artifact@v4');
 assert.equal(artifact.if,"steps.validation.outputs.receipt_ready == 'true'");
 assert.equal(artifact.with.path,'.local/ci/receipt.json');assert.equal(artifact.with['if-no-files-found'],'error');
 assert.equal(String(artifact.with['include-hidden-files']),'true');assert.equal(String(artifact.with.overwrite),'true');
 assert.match(runText(jobs['static-checks']),/--ignore-scripts .*yaml@2\.8\.2/);
});

async function fixture(action){
 const directory=await mkdtemp(join(tmpdir(),'otthonra-ci-workflow-'));
 const previousDirectory=process.cwd(),previousEnv={};
 for(const key of ['GITHUB_WORKSPACE','GITHUB_RUN_ATTEMPT','CI_JOB_RESULTS','CI_BROWSER_RESULTS'])previousEnv[key]=process.env[key];
 try{
  await mkdir(join(directory,'.github/workflows'),{recursive:true});await mkdir(join(directory,'scripts/ci'),{recursive:true});
  await writeFile(join(directory,'.github/workflows/ci.yml'),workflowText);
  for(const name of ['reuse-validation.mjs','select-tests.mjs','change-scope.mjs']){
   await writeFile(join(directory,'scripts/ci',name),await readFile(new URL('scripts/ci/'+name,root)));
  }
  const git=(...args)=>execFileSync('git',args,{cwd:directory,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  git('init','--quiet');git('add','.');git('-c','user.name=CI fixture','-c','user.email=ci@example.test','commit','--quiet','-m','Fixture');
  process.chdir(directory);process.env.GITHUB_WORKSPACE=directory;process.env.GITHUB_RUN_ATTEMPT='1';
  const identity=readCheckoutIdentity(directory);
  const context={repo:{owner:'st-agnes',repo:'ingatlan'},payload:{repository:{id:1441962351}},
   sha:identity.checkoutSha,eventName:'pull_request',ref:'refs/pull/35/merge',runId:1000};
  const outputs={reuse:'false',tree:identity.tree,checkout_sha:identity.checkoutSha,workflow_blob_sha:identity.workflowBlobSha,
   selection:JSON.stringify(FULL_SELECTION),selected_jobs:JSON.stringify(FULL_SELECTION.jobs),browser_groups:JSON.stringify(FULL_SELECTION.browserGroups),backend_mode:FULL_SELECTION.backendMode};
  const needs={plan:{result:'success',outputs},...Object.fromEntries(REQUIRED_JOBS.map(name=>[name,{result:'success'}]))};
  const state={directory,identity,context,needs,outputs:{},messages:[]};
  state.select=selection=>{
   selection=normalizeSelection(selection);
   Object.assign(state.needs.plan.outputs,{selection:JSON.stringify(selection),selected_jobs:JSON.stringify(selection.jobs),
    browser_groups:JSON.stringify(selection.browserGroups.length?selection.browserGroups:['map']),backend_mode:selection.backendMode});
   for(const name of REQUIRED_JOBS)state.needs[name]={result:name==='guided-forms-and-discovery'||selection.jobs.includes(name)?'success':'skipped'};
  };
  state.execute=async(id,github={})=>{
   state.outputs={};process.env.CI_JOB_RESULTS=JSON.stringify(state.needs);process.env.CI_BROWSER_RESULTS=JSON.stringify(state.needs);
   const core={setOutput:(key,value)=>{state.outputs[key]=value;},info:message=>state.messages.push(message)};
   await new AsyncFunction('github','context','core',scriptFor(id))(github,state.context,core);
  };
  await action(state);
 }finally{
  process.chdir(previousDirectory);
  for(const [key,value]of Object.entries(previousEnv))if(value===undefined)delete process.env[key];else process.env[key]=value;
  await rm(directory,{recursive:true,force:true});
 }
}

function changedPathsGithub(f,paths){
 const baseSha='a'.repeat(40),headSha='b'.repeat(40);
 f.context.eventName='pull_request';f.context.ref='refs/pull/35/merge';
 f.context.payload.pull_request={base:{sha:baseSha,repo:{id:1441962351}},head:{sha:headSha,repo:{id:1441962351}}};
 const baseline={id:800,run_attempt:1,head_sha:baseSha,event:'push',path:'.github/workflows/ci.yml',
  repository:{id:1441962351},head_repository:{id:1441962351},status:'completed',conclusion:'success'};
 return {rest:{git:{getCommit:async()=>({data:{sha:f.identity.checkoutSha,tree:{sha:f.identity.tree},parents:[{sha:baseSha},{sha:headSha}]}})},
  actions:{listWorkflowRuns:async()=>({data:{workflow_runs:[baseline]}}),getWorkflowRun:async()=>({data:baseline})},
  repos:{compareCommitsWithBasehead:async()=>({data:{status:'ahead',base_commit:{sha:baseSha},merge_base_commit:{sha:baseSha},
   files:paths.map(filename=>({filename,status:'modified'})),total_files:paths.length}})}}};
}

test('the actual inline plan safely falls back to full and emits canonical selected jobs and browser groups',()=>fixture(async f=>{
 for(const eventName of ['pull_request','workflow_dispatch']){
  f.context.eventName=eventName;await f.execute('plan',{rest:{}});
  assert.equal(f.outputs.reuse,'false');assert.equal(f.outputs.tree,f.identity.tree);
  assert.equal(f.outputs.checkout_sha,f.identity.checkoutSha);assert.equal(f.outputs.workflow_blob_sha,f.identity.workflowBlobSha);
  assert.equal(f.outputs.artifact_name,receiptArtifactName(f.identity.tree));
  assert.deepEqual(JSON.parse(f.outputs.selection),FULL_SELECTION);
  assert.deepEqual(JSON.parse(f.outputs.selected_jobs),FULL_SELECTION.jobs);assert.equal(f.outputs.backend_mode,'integration');
  assert.deepEqual(JSON.parse(f.outputs.browser_groups),FULL_SELECTION.browserGroups);
 }
 for(const [paths,selection]of [
  [['AGENTS.md'],{mode:'selected',backendMode:'none',jobs:[],browserGroups:[]}],
  [['backend/Otthonra.Api/TransactionalEmail.cs'],{mode:'selected',backendMode:'unit',jobs:['build-and-test'],browserGroups:[]}],
  [['docs/CI-TESTING.md'],{mode:'selected',backendMode:'none',jobs:['static-checks'],browserGroups:[]}],
  [['tests/neighborhood-map-browser.test.mjs'],{mode:'selected',backendMode:'none',jobs:['browser-tests'],browserGroups:['map']}]
 ]){
  await f.execute('plan',changedPathsGithub(f,paths));
  assert.equal(f.outputs.reuse,'false');assert.deepEqual(JSON.parse(f.outputs.selection),selection);
  assert.deepEqual(JSON.parse(f.outputs.selected_jobs),selection.jobs);assert.equal(f.outputs.backend_mode,selection.backendMode);
  assert.deepEqual(JSON.parse(f.outputs.browser_groups),selection.browserGroups.length?selection.browserGroups:['map']);
  f.select(selection);
  await f.execute('guided-forms-and-discovery');
 }
 f.context.eventName='workflow_dispatch';f.context.payload.inputs={full_suite:true};
 await f.execute('plan',{rest:{}});assert.deepEqual(JSON.parse(f.outputs.selection),FULL_SELECTION);
}));

test('the actual inline aggregate writes truthful full and selected receipts after exactly the selected jobs succeed',()=>fixture(async f=>{
 for(const selection of [FULL_SELECTION,{mode:'selected',backendMode:'none',jobs:[],browserGroups:[]},
  {mode:'selected',backendMode:'unit',jobs:['build-and-test'],browserGroups:[]},
  {mode:'selected',backendMode:'none',jobs:['static-checks'],browserGroups:[]},
  {mode:'selected',backendMode:'none',jobs:['browser-tests'],browserGroups:['map']}]){
  f.select(selection);await f.execute('ci-validation');
  assert.equal(f.outputs.full_validation,String(selection.mode==='full'));assert.equal(f.outputs.receipt_ready,'true');
  const receipt=JSON.parse(await readFile(join(f.directory,'.local/ci/receipt.json'),'utf8'));
  assert.equal(receipt.tree,f.identity.tree);assert.equal(receipt.mode,selection.mode);
  assert.deepEqual(receipt.requiredJobs,REQUIRED_JOBS.filter(name=>name==='guided-forms-and-discovery'||selection.jobs.includes(name)));
  assert.deepEqual(receipt.browserGroups,selection.browserGroups);assert.equal(receipt.backendMode,selection.backendMode);
 }
}));

test('the actual inline aggregate rejects failed, missing or skipped selected groups and a failed, changed or invalid plan',()=>fixture(async f=>{
 for(const name of REQUIRED_JOBS)for(const result of ['failure','cancelled','skipped',undefined]){
  const before=f.needs[name];if(result===undefined)delete f.needs[name];else f.needs[name]={result};
  await assert.rejects(f.execute('ci-validation'),/requires .*succeed/);f.needs[name]=before;
 }
 f.needs.plan.result='failure';await assert.rejects(f.execute('ci-validation'),/plan did not succeed/);f.needs.plan.result='success';
 const tree=f.needs.plan.outputs.tree;
 f.needs.plan.outputs.tree='0'.repeat(40);await assert.rejects(f.execute('ci-validation'),/checkout identity changed/);f.needs.plan.outputs.tree=tree;
 for(const selection of [
  {mode:'selected',backendMode:'none',jobs:['static-checks'],browserGroups:[]},
  {mode:'selected',backendMode:'none',jobs:['browser-tests'],browserGroups:['map']}
 ]){
  f.select(selection);
  for(const name of [...selection.jobs,'guided-forms-and-discovery'])for(const result of ['failure','cancelled','skipped',undefined]){
   if(result===undefined)delete f.needs[name];else f.needs[name]={result};
   await assert.rejects(f.execute('ci-validation'),/requires .*succeed/);f.needs[name]={result:'success'};
  }
  const unselected=REQUIRED_JOBS.find(name=>f.needs[name].result==='skipped');
  for(const result of ['success','failure','cancelled']){
   f.needs[unselected]={result};await assert.rejects(f.execute('ci-validation'),/intentionally skipped/);
  }
  f.needs[unselected]={result:'skipped'};
 }
 for(const selection of [undefined,'invalid-json',JSON.stringify({mode:'selected',backendMode:'none',jobs:['browser-tests'],browserGroups:['fake']}),
  JSON.stringify({mode:'full',backendMode:'integration',jobs:['static-checks'],browserGroups:[]}),
  JSON.stringify({mode:'selected',backendMode:'none',jobs:[],browserGroups:['map']})]){
  f.needs.plan.outputs.selection=selection;await assert.rejects(f.execute('ci-validation'),/selection/);
 }
 await assert.rejects(access(join(f.directory,'.local/ci/receipt.json')));
}));

test('the actual inline main plan accepts verified full or selected proof and emits no chained receipt',()=>fixture(async f=>{
 f.context.eventName='push';f.context.ref='refs/heads/main';
 const baseSha='a'.repeat(40);
 for(const [paths,selection]of [[null,FULL_SELECTION],
  [['AGENTS.md'],{mode:'selected',backendMode:'none',jobs:[],browserGroups:[]}],
  [['backend/Otthonra.Api/TransactionalEmail.cs'],{mode:'selected',backendMode:'unit',jobs:['build-and-test'],browserGroups:[]}],
  [['docs/CI-TESTING.md'],{mode:'selected',backendMode:'none',jobs:['static-checks'],browserGroups:[]}],
  [['tests/neighborhood-map-browser.test.mjs'],{mode:'selected',backendMode:'none',jobs:['browser-tests'],browserGroups:['map']}]
 ]){
  f.select(selection);f.needs.plan.outputs.reuse='false';
  if(paths)f.context.payload.before=baseSha;else delete f.context.payload.before;
  const sourceContext={...f.context,eventName:'workflow_dispatch',runId:900};
  const receipt=makeValidationReceipt({context:sourceContext,...f.identity,runAttempt:1,needs:f.needs});
  const archive=execFileSync('python3',['-c',"import base64,io,sys,zipfile\nb=io.BytesIO()\nwith zipfile.ZipFile(b,'w',zipfile.ZIP_DEFLATED) as z: z.writestr('receipt.json',base64.b64decode(sys.argv[1]))\nsys.stdout.buffer.write(b.getvalue())",Buffer.from(JSON.stringify(receipt)).toString('base64')],{stdio:['ignore','pipe','pipe'],timeout:5000});
  const run={id:900,run_attempt:1,head_sha:f.identity.checkoutSha,event:'workflow_dispatch',status:'completed',conclusion:'success',updated_at:new Date().toISOString(),
   path:'.github/workflows/ci.yml',repository:{id:1441962351},head_repository:{id:1441962351}};
  const baseline={...run,id:800,head_sha:baseSha,event:'push'};
  const artifact={id:901,name:receiptArtifactName(f.identity.tree),expired:false,size_in_bytes:archive.length,
   workflow_run:{id:900,repository_id:1441962351,head_repository_id:1441962351,head_sha:f.identity.checkoutSha}};
  const successfulNames=new Set(['Plan CI validation','CI validation',...receipt.requiredJobs.flatMap(name=>name==='browser-tests'
   ?selection.browserGroups.map(group=>`Browser regression (${group})`):[backendValue(jobs[name].name,selection.backendMode)])]);
  const github={rest:{actions:{
   listArtifactsForRepo:async()=>({data:{artifacts:[artifact]}}),listWorkflowRuns:async()=>({data:{workflow_runs:[baseline]}}),
   getWorkflowRun:async({run_id})=>({data:run_id===800?baseline:run}),downloadArtifact:async()=>({data:archive}),
   listJobsForWorkflowRun:async()=>({data:{jobs:[...REQUIRED_JOB_NAMES,'Backend unit tests (no MySQL)','Plan CI validation','CI validation'].map(name=>
    ({name,status:'completed',conclusion:successfulNames.has(name)?'success':'skipped'}))}})
  },git:{getCommit:async()=>({data:{sha:f.identity.checkoutSha,tree:{sha:f.identity.tree},parents:[]}})},
  repos:{getContent:async({path})=>({data:{type:'file',sha:{'.github/workflows/ci.yml':f.identity.workflowBlobSha,
   'scripts/ci/reuse-validation.mjs':f.identity.reuseBlobSha,'scripts/ci/select-tests.mjs':f.identity.selectorBlobSha,
   'scripts/ci/change-scope.mjs':f.identity.scopeBlobSha}[path]}}),
   compareCommitsWithBasehead:async()=>({data:{status:'ahead',base_commit:{sha:baseSha},merge_base_commit:{sha:baseSha},
    files:paths.map(filename=>({filename,status:'modified'})),total_files:paths.length}})}}};
  await f.execute('plan',github);assert.equal(f.outputs.reuse,'true');assert.equal(f.outputs.source_run_id,900);assert.equal(f.outputs.source_attempt,1);
  assert.deepEqual(JSON.parse(f.outputs.selection),selection);
  f.needs.plan.outputs=Object.fromEntries(Object.entries(f.outputs).map(([key,value])=>[key,String(value)]));
  for(const name of REQUIRED_JOBS)f.needs[name]={result:name==='guided-forms-and-discovery'?'success':'skipped'};
  await f.execute('guided-forms-and-discovery');
  await f.execute('ci-validation');assert.equal(f.outputs.full_validation,'false');assert.equal(f.outputs.receipt_ready,'false');
  for(const name of REQUIRED_JOBS){
   const before=f.needs[name];f.needs[name]={result:'failure'};
   await assert.rejects(f.execute('ci-validation'),/guided gate to pass/);f.needs[name]=before;
  }
 }
 await assert.rejects(access(join(f.directory,'.local/ci/receipt.json')));
}));

test('the guided-browser check is strict for selected, unselected, full and verified reused runs',()=>fixture(async f=>{
 await f.execute('guided-forms-and-discovery');
 for(const result of ['failure','cancelled','skipped']){
  f.needs['browser-tests'].result=result;await assert.rejects(f.execute('guided-forms-and-discovery'),/Every selected browser regression/);
 }
 f.select({mode:'selected',backendMode:'none',jobs:['static-checks'],browserGroups:[]});await f.execute('guided-forms-and-discovery');
 for(const result of ['success','failure','cancelled',undefined]){
  if(result===undefined)delete f.needs['browser-tests'];else f.needs['browser-tests'].result=result;
  await assert.rejects(f.execute('guided-forms-and-discovery'),/Every selected browser regression/);
 }
 f.select({mode:'selected',backendMode:'none',jobs:['browser-tests'],browserGroups:['map']});await f.execute('guided-forms-and-discovery');
 f.select({mode:'selected',backendMode:'none',jobs:['browser-tests'],browserGroups:['photo-ocr-1','photo-ocr-2']});await f.execute('guided-forms-and-discovery');
 for(const result of ['failure','cancelled','skipped']){f.needs['browser-tests'].result=result;await assert.rejects(f.execute('guided-forms-and-discovery'),/Every selected browser regression/);}
 f.needs['browser-tests'].result='success';
 f.needs.plan.result='cancelled';await assert.rejects(f.execute('guided-forms-and-discovery'),/plan did not succeed/);f.needs.plan.result='success';
 for(const selection of [undefined,'invalid-json',JSON.stringify({mode:'selected',backendMode:'none',jobs:[],browserGroups:['map']}),
  JSON.stringify({mode:'selected',backendMode:'none',jobs:['browser-tests'],browserGroups:['fake']}),
  JSON.stringify({mode:'selected',backendMode:'none',jobs:['browser-tests'],browserGroups:['map','map']}),
  JSON.stringify({mode:'selected',backendMode:'none',jobs:['browser-tests'],browserGroups:['workspace','map']})]){
  f.needs.plan.outputs.selection=selection;await assert.rejects(f.execute('guided-forms-and-discovery'));
 }
 f.select(FULL_SELECTION);f.needs['browser-tests'].result='skipped';
 f.context.eventName='push';f.context.ref='refs/heads/main';
 f.needs.plan.outputs={...f.needs.plan.outputs,reuse:'true',source_run_id:'900',source_attempt:'1'};
 await f.execute('guided-forms-and-discovery');
 f.needs.plan.outputs.selection=JSON.stringify({mode:'selected',backendMode:'none',jobs:['browser-tests'],browserGroups:['fake']});
 await assert.rejects(f.execute('guided-forms-and-discovery'),/selection/);
 f.needs.plan.outputs.selection=JSON.stringify(FULL_SELECTION);
 f.context.eventName='pull_request';await assert.rejects(f.execute('guided-forms-and-discovery'),/verified main-branch plan/);
}));
