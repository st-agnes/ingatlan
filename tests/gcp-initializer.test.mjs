/** Offline deployment ordering, ownership and immutable execution proof. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {copyFile, mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {INITIALIZER_JOB, assertOwnedInitializer, buildInitializerJob, initializationTarget,
  verifyInitializerExecution} from '../scripts/gcp/prepare-initializer.mjs';
import {buildCloudRunService} from '../scripts/gcp/prepare-run.mjs';
import {DEV_PROPERTY_IMAGES} from '../scripts/gcp/prepare-site.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));
const config = {
  projectId: 'ingatlan-513620', projectNumber: '123456789012', region: 'europe-west1',
  serviceName: 'otthonra-api-dev', registry: 'otthonra-dev', sqlInstance: 'otthonra-mysql-dev',
  connectionName: 'ingatlan-513620:europe-west1:otthonra-mysql-dev', databaseName: 'otthonra_dev', databaseUser: 'otthonra_dev',
  mysqlSecret: 'otthonra-mysql-dev', jwtSecret: 'otthonra-jwt-dev', siteId: 'otthonra-dev-123456789012',
  runtimeServiceAccount: 'otthonra-runtime-dev@ingatlan-513620.iam.gserviceaccount.com',
  deployServiceAccount: 'otthonra-deploy-dev@ingatlan-513620.iam.gserviceaccount.com',
  workloadIdentityProvider: 'projects/123456789012/locations/global/workloadIdentityPools/otthonra-dev/providers/github'
};
const labels = {app: 'otthonra', environment: 'dev', 'managed-by': 'otthonra-bootstrap', 'cloud.googleapis.com/location': config.region};
const existingService = {kind: 'Service', metadata: {name: config.serviceName, namespace: config.projectNumber, labels},
  spec: {traffic: [{latestRevision: true, percent: 100}, {tag: 'fh-existing', revisionName: config.serviceName + '-old-123', percent: 0}]}};
const existingJob = {kind: 'Job', metadata: {name: INITIALIZER_JOB, namespace: config.projectNumber, labels},
  spec: {template: {spec: {template: {spec: {serviceAccountName: config.runtimeServiceAccount}}}}}};
const imageDigest = 'europe-west1-docker.pkg.dev/ingatlan-513620/otthonra-dev/otthonra-api@sha256:' + 'b'.repeat(64);
const input = {config, existingJob, imageDigest, revisionSuffix: 'dev-20261129130000-123', deploymentRequestedAt: '2026-11-29T13:00:00.000Z'};
const executionName = INITIALIZER_JOB + '-abc12';

function execution(job = buildInitializerJob(input)) {
  return {apiVersion: 'run.googleapis.com/v1', kind: 'Execution', metadata: {
    name: executionName, namespace: config.projectNumber,
    labels: {...labels, 'run.googleapis.com/job': INITIALIZER_JOB}
  }, spec: structuredClone(job.spec.template.spec), status: {
    conditions: [{type: 'Completed', status: 'True'}], succeededCount: 1,
    completionTime: '2026-11-29T13:01:00.000Z'
  }};
}

test('one bounded initializer uses the same immutable image and identity as the read-only API', () => {
  const job = buildInitializerJob(input), service = buildCloudRunService({...input, existingService});
  const spec = job.spec.template.spec, task = spec.template.spec, [container] = task.containers;
  assert.equal(job.metadata.name, INITIALIZER_JOB);
  assert.equal(spec.taskCount, 1); assert.equal(spec.parallelism, 1);
  assert.equal(task.maxRetries, 0); assert.equal(task.timeoutSeconds, 900);
  assert.equal(task.serviceAccountName, config.runtimeServiceAccount);
  assert.equal(task.containers.length, 1);
  assert.equal(container.image, imageDigest);
  assert.deepEqual(container.command, ['dotnet']);
  assert.deepEqual(container.args, ['Otthonra.Api.dll', '--initialize-database']);
  assert.deepEqual(container.resources.limits, {cpu: '1000m', memory: '1Gi'});
  assert.equal(container.ports, undefined); assert.equal(container.startupProbe, undefined);
  const env = Object.fromEntries(container.env.map(item => [item.name, item]));
  const apiEnv = Object.fromEntries(service.spec.template.spec.containers[0].env.map(item => [item.name, item]));
  for (const key of ['Database__InitializationMode', 'Database__DeploymentId', 'Database__DeploymentImage', 'Database__DeploymentRequestedAt'])
    assert.deepEqual(env[key], apiEnv[key]);
  assert.equal(env.Database__Initialize.value, 'true'); assert.equal(apiEnv.Database__Initialize.value, 'false');
  assert.equal(env.Database__StartSqlProxy.value, 'true'); assert.equal(apiEnv.Database__StartSqlProxy, undefined);
  assert.equal(env.Database__SqlConnectionName.value, config.connectionName);
  assert.deepEqual(container.env.filter(item => item.valueFrom).map(item => item.valueFrom.secretKeyRef),
    [{name: config.mysqlSecret, key: 'latest'}, {name: config.jwtSecret, key: 'latest'}]);
  assert.equal(env.Geocoding__Google__ApiKey, undefined);
  assert.equal(env.Database__SeedTestFixtures.value, 'true');
  assert.equal(service.spec.traffic[1].tag, 'fh-existing');
});

test('foreign jobs, mutable images and invalid deployment inputs cannot produce a job', () => {
  for (const mutate of [value => value.kind = 'Service', value => value.metadata.name = 'otthonra-initialize-prod',
    value => value.metadata.namespace = '999999999999', value => value.metadata.labels.environment = 'prod',
    value => value.metadata.labels['cloud.googleapis.com/location'] = 'us-central1',
    value => value.spec.template.spec.template.spec.serviceAccountName = config.deployServiceAccount]) {
    const job = structuredClone(existingJob); mutate(job);
    assert.throws(() => buildInitializerJob({...input, existingJob: job}), /bootstrap-managed test initializer/);
  }
  for (const change of [{imageDigest: imageDigest.replace('@sha256:' + 'b'.repeat(64), ':latest')},
    {imageDigest: imageDigest.replace('otthonra-dev/', 'otthonra-prod/')}, {revisionSuffix: 'INVALID'},
    {deploymentRequestedAt: undefined}, {deploymentRequestedAt: '2026-02-30T13:00:00.000Z'},
    {deploymentRequestedAt: 'private-secret-marker'}, {config: {...config, serviceName: 'otthonra-api-prod'}}])
    assert.throws(() => buildInitializerJob({...input, ...change}), error => !error.message.includes('private-secret-marker'));
});

test('legacy image preparation binds the same fixed R2 bucket and secret selectors as the API', () => {
  const imageConfig = {...config, ...DEV_PROPERTY_IMAGES};
  const job = buildInitializerJob({...input, config: imageConfig});
  const api = buildCloudRunService({...input, config: imageConfig, existingService});
  const jobEnv = Object.fromEntries(job.spec.template.spec.template.spec.containers[0].env.map(item => [item.name, item]));
  const apiEnv = Object.fromEntries(api.spec.template.spec.containers[0].env.map(item => [item.name, item]));
  for (const name of ['Enabled', 'Endpoint', 'Bucket', 'PublicBaseUrl', 'AccessKeyId', 'SecretAccessKey'])
    assert.deepEqual(jobEnv['PropertyImages__' + name], apiEnv['PropertyImages__' + name]);
  for (const name of ['AccessKeyId', 'SecretAccessKey']) {
    assert.equal(jobEnv['PropertyImages__' + name].value, undefined);
    assert.equal(jobEnv['PropertyImages__' + name].valueFrom.secretKeyRef.key, 'latest');
  }
  assert.equal(jobEnv.Geocoding__Google__ApiKey, undefined);
});

test('execution proof matches the immutable v1 Execution spec, not latest execution metadata', () => {
  const value = execution();
  assert.deepEqual(verifyInitializerExecution({...input, execution: value, executionName}), {
    completed: true, executionName, deploymentId: config.serviceName + '-' + input.revisionSuffix
  });
  for (const mutate of [item => item.kind = 'Job', item => item.metadata.name = INITIALIZER_JOB + '-old00',
    item => item.metadata.namespace = '999999999999', item => item.metadata.labels['run.googleapis.com/job'] = 'foreign',
    item => item.metadata.labels['cloud.googleapis.com/location'] = 'us-central1', item => item.spec.taskCount = 2,
    item => item.spec.parallelism = 2, item => item.spec.template.spec.containers[0].image = imageDigest.replace(/b/g, 'c'),
    item => item.spec.template.spec.containers[0].args = [], item => item.spec.template.spec.containers.push({}),
    item => item.spec.template.spec.containers[0].env.find(env => env.name === 'Database__DeploymentId').value = 'old',
    item => item.spec.template.spec.containers[0].env.find(env => env.name === 'Database__DeploymentImage').value = 'sha256:' + 'c'.repeat(64),
    item => item.status.conditions[0].status = 'False', item => item.status.conditions = [],
    item => item.status.succeededCount = 0, item => item.status.failedCount = 1, item => item.status.runningCount = 1,
    item => item.status.cancelledCount = 1, item => item.status.completionTime = '2026-11-29T12:00:00.000Z']) {
    const invalid = structuredClone(value); mutate(invalid);
    assert.throws(() => verifyInitializerExecution({...input, execution: invalid, executionName}));
  }
  assert.throws(() => verifyInitializerExecution({...input, execution: value, executionName: 'foreign-job-abc12'}));
});

async function sandbox(action) {
  const root = await mkdtemp(join(tmpdir(), 'otthonra-initializer-'));
  try { return await action(root); } finally { await rm(root, {recursive: true, force: true}); }
}

test('real deploy script gates API replacement on this successful execution and never retries an uncertain run', async () => {
  for (const scenario of ['ready', 'execute-failed', 'proof-failed', 'job-missing', 'foreign-job']) await sandbox(async root => {
    await mkdir(join(root, 'scripts/gcp'), {recursive: true}); await mkdir(join(root, 'bin')); await mkdir(join(root, '.local/gcp'), {recursive: true});
    for (const name of ['deploy-dev.sh', 'prepare-site.mjs', 'prepare-run.mjs', 'prepare-initializer.mjs'])
      await copyFile(join(repository, 'scripts/gcp', name), join(root, 'scripts/gcp', name));
    await writeFile(join(root, '.local/gcp/dev-config.json'), JSON.stringify(config));
    await writeFile(join(root, 'fixtures.json'), JSON.stringify({existingJob, existingService}));
    await writeFile(join(root, 'bin/gcloud'), `#!/usr/bin/env node
const fs=require('node:fs'),a=process.argv.slice(2),s=process.env.SCENARIO,f=JSON.parse(fs.readFileSync('fixtures.json'));
fs.appendFileSync('calls.jsonl',JSON.stringify(a)+'\\n');const c=a.slice(0,4).join(' ');
if(c==='run services describe otthonra-api-dev')console.log(JSON.stringify(f.existingService));
else if(c==='run jobs describe otthonra-initialize-dev'){
 if(s==='job-missing'){console.error('Cannot find job');process.exit(1);}
 if(s==='foreign-job')f.existingJob.metadata.labels.environment='prod';console.log(JSON.stringify(f.existingJob));
}else if(a.slice(0,3).join(' ')==='auth application-default print-access-token')process.exit(0);
else if(a.slice(0,3).join(' ')==='run jobs replace')fs.copyFileSync(a[3],'job.json');
else if(c==='run jobs execute otthonra-initialize-dev'){
 if(s==='execute-failed'){console.error('Execution result unknown');process.exit(9);}console.log('otthonra-initialize-dev-abc12');
}else if(c==='run jobs executions describe'){
 const j=JSON.parse(fs.readFileSync('job.json')),e={kind:'Execution',metadata:{name:a[4],namespace:'123456789012',labels:{...j.metadata.labels,'run.googleapis.com/job':j.metadata.name}},spec:j.spec.template.spec,status:{conditions:[{type:'Completed',status:s==='proof-failed'?'False':'True'}],succeededCount:1,completionTime:new Date().toISOString()}};console.log(JSON.stringify(e));
}else if(a.slice(0,3).join(' ')==='run services replace'){
 fs.copyFileSync(a[3],'service.json');process.exit(43);
}else process.exit(91);
`, {mode: 0o700});
    const result = spawnSync('bash', ['scripts/gcp/deploy-dev.sh', '--image', imageDigest], {
      cwd: root, encoding: 'utf8', timeout: 15000, env: {...process.env, PATH: join(root, 'bin') + ':' + process.env.PATH, SCENARIO: scenario}
    });
    const calls = (await readFile(join(root, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    const replace = calls.findIndex(a => a.slice(0, 3).join(' ') === 'run services replace');
    const executes = calls.filter(a => a.slice(0, 3).join(' ') === 'run jobs execute');
    assert.equal(calls.some(a => a.includes('add-iam-policy-binding') || a.includes('create')), false);
    if (scenario === 'ready') {
      assert.equal(result.status, 43, result.stderr);
      const completed = calls.findIndex(a => a.slice(0, 4).join(' ') === 'run jobs executions describe');
      assert.ok(completed > 0 && replace > completed);
      assert.equal(executes.length, 1); assert.ok(executes[0].includes('--wait'));
      const job = JSON.parse(await readFile(join(root, 'job.json'), 'utf8'));
      const service = JSON.parse(await readFile(join(root, 'service.json'), 'utf8'));
      const get = (env, name) => env.find(item => item.name === name)?.value;
      assert.equal(get(job.spec.template.spec.template.spec.containers[0].env, 'Database__DeploymentId'), service.spec.template.metadata.name);
    } else {
      assert.notEqual(result.status, 0); assert.equal(replace, -1, result.stdout + result.stderr);
      assert.equal(executes.length, ['execute-failed', 'proof-failed'].includes(scenario) ? 1 : 0);
      if (scenario === 'job-missing') assert.match(result.stderr, /bootstrap-dev.sh --project ingatlan-513620/);
    }
  });
});

test('bootstrap recognizes the real missing-job SDK message and creates only an unexecuted resource-scoped placeholder', async () => {
  const source = await readFile(join(repository, 'scripts/gcp/bootstrap-dev.sh'), 'utf8');
  const describe = source.slice(source.indexOf('describe() {'), source.indexOf('\ngc projects describe'));
  const section = source.slice(source.indexOf("step 'Telepítéskori tesztadatbázis-előkészítő'"), source.indexOf("step 'Óránkénti teszt kreditvisszatérítés'"));
  for (const scenario of ['missing', 'ready', 'foreign', 'denied', 'different-missing']) await sandbox(async root => {
    await mkdir(join(root, 'bin'));
    await writeFile(join(root, 'job.json'), JSON.stringify(scenario === 'foreign' ? {...existingJob, metadata: {...existingJob.metadata, namespace: '999999999999'}} : existingJob));
    await writeFile(join(root, 'bin/gcloud'), `#!/usr/bin/env node
const fs=require('node:fs'),a=process.argv.slice(2);fs.appendFileSync(process.env.CALLS,JSON.stringify(a)+'\\n');
if(a.includes('describe')){
 if(process.env.SCENARIO==='missing'){console.error('ERROR: (gcloud.run.jobs.describe) Cannot find job [otthonra-initialize-dev].');process.exit(1);}
 if(process.env.SCENARIO==='different-missing'){console.error('ERROR: (gcloud.run.jobs.describe) Cannot find job [foreign-job].');process.exit(1);}
 if(process.env.SCENARIO==='denied'){console.error('ERROR: (gcloud.run.jobs.describe) PERMISSION_DENIED: Cannot find job [otthonra-initialize-dev].');process.exit(1);}
 process.stdout.write(fs.readFileSync(process.env.JOB));
}
`, {mode: 0o700});
    const program = `set -euo pipefail\ntemporary="$WORKSPACE"\nhelper="$HELPER"\nproject_id=ingatlan-513620\nproject_number=123456789012\nregion=europe-west1\nruntime_account=${config.runtimeServiceAccount}\ndeploy_account=${config.deployServiceAccount}\nlabels='app=otthonra,environment=dev,managed-by=otthonra-bootstrap'\ngc() { gcloud --project="$project_id" --quiet "$@"; }\nstep() { :; }\n${describe}\n${section}`;
    await writeFile(join(root, 'bootstrap.sh'), program);
    const result = spawnSync('bash', ['bootstrap.sh'], {cwd: root, encoding: 'utf8', timeout: 10000,
      env: {...process.env, PATH: join(root, 'bin') + ':' + process.env.PATH, WORKSPACE: root, HELPER: join(repository, 'scripts/gcp/bootstrap-dev.py'),
        CALLS: join(root, 'calls.jsonl'), JOB: join(root, 'job.json'), SCENARIO: scenario}});
    const calls = (await readFile(join(root, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(calls.some(a => a.includes('execute')), false);
    if (['missing', 'ready'].includes(scenario)) {
      assert.equal(result.status, 0, result.stderr);
      const creates = calls.filter(a => a.includes('create'));
      assert.equal(creates.length, scenario === 'missing' ? 1 : 0);
      if (creates.length) {
        assert.ok(creates[0].includes('--command=/otthonra-initializer-not-configured'));
        assert.ok(creates[0].includes('--max-retries=0'));
      }
      const grant = calls.find(a => a.includes('add-iam-policy-binding'));
      assert.ok(grant.includes('otthonra-initialize-dev')); assert.ok(grant.includes('--role=roles/run.developer'));
      assert.ok(!grant.includes('projects'));
    } else {
      assert.notEqual(result.status, 0); assert.equal(calls.length, 1);
    }
  });
});
