import assert from 'node:assert/strict';
import test from 'node:test';
import {copyFile, mkdtemp, mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildCloudRunService, SQL_PROXY_IMAGE} from '../scripts/gcp/prepare-run.mjs';
import {DEV_PROPERTY_IMAGES, DEV_SES_EMAIL} from '../scripts/gcp/prepare-site.mjs';
import {buildInitializerJob} from '../scripts/gcp/prepare-initializer.mjs';

const config = {
  emailTestScenarios: false,
  projectId: 'ingatlan-513620', projectNumber: '123456789012', region: 'europe-west1',
  serviceName: 'otthonra-api-dev', registry: 'otthonra-dev', sqlInstance: 'otthonra-mysql-dev',
  connectionName: 'ingatlan-513620:europe-west1:otthonra-mysql-dev', databaseName: 'otthonra_dev', databaseUser: 'otthonra_dev',
  mysqlSecret: 'otthonra-mysql-dev', jwtSecret: 'otthonra-jwt-dev', siteId: 'otthonra-dev-123456789012',
  runtimeServiceAccount: 'otthonra-runtime-dev@ingatlan-513620.iam.gserviceaccount.com',
  deployServiceAccount: 'otthonra-deploy-dev@ingatlan-513620.iam.gserviceaccount.com',
  workloadIdentityProvider: 'projects/123456789012/locations/global/workloadIdentityPools/otthonra-dev/providers/github'
};
const existingService = {
  metadata: {name: config.serviceName, namespace: config.projectNumber, labels: {
    app: 'otthonra', environment: 'dev', 'managed-by': 'otthonra-bootstrap', 'cloud.googleapis.com/location': config.region
  }},
  spec: {traffic: [{latestRevision: true, percent: 100}]}
};
const imageDigest = 'europe-west1-docker.pkg.dev/ingatlan-513620/otthonra-dev/otthonra-api@sha256:' + 'a'.repeat(64);
const input = {config, existingService, imageDigest, revisionSuffix: 'dev-20261104-123', deploymentRequestedAt: '2026-11-29T13:00:00.000Z'};
const sesConfig = {...DEV_SES_EMAIL, emailEnabled: true, emailFromAddress: 'noreply@lakaspiac.com',
  emailFromName: 'lakáspiac.com', emailPublicOrigin: `https://${config.siteId}.web.app`, emailAllowedRecipients: ['tester@lakaspiac.com']};

function service(change = {}) { return buildCloudRunService({...input, ...change}); }

async function deploymentProbe(manifest, args, action, environment = {}) {
  const root = await mkdtemp(join(tmpdir(), 'otthonra-geocoding-config-'));
  try {
    const bin = join(root, 'bin'), script = join(root, 'scripts/gcp'), local = join(root, '.local/gcp');
    await Promise.all([mkdir(bin), mkdir(script, {recursive: true}), mkdir(local, {recursive: true})]);
    for (const name of ['deploy-dev.sh', 'prepare-site.mjs'])
      await copyFile(new URL('../scripts/gcp/' + name, import.meta.url), join(script, name));
    const original = JSON.stringify(manifest, null, 2) + '\n';
    const configPath = join(local, 'config with spaces.json'), observed = join(root, 'observed.json');
    await writeFile(configPath, original, {mode: 0o600});
    // Stop at the very first gcloud call, before credentials, Docker or cloud
    // mutations. Observe the real script's private effective manifest.
    await writeFile(join(bin, 'gcloud'), `#!/usr/bin/env node
const fs=require('node:fs'),path=require('node:path');
fs.appendFileSync('calls.jsonl',JSON.stringify(process.argv.slice(2))+'\\n');
if(process.argv.slice(2,5).join(' ')==='secrets versions describe') {
 if(process.argv.includes('otthonra-ses-access-key-dev') || process.argv.includes('otthonra-ses-secret-key-dev')) {
  if(process.env.SES_SECRET_FAILURE==='true'){console.error('private-ses-marker-do-not-log');process.exit(1);}
  console.log(process.env.SES_SECRET_STATE || 'ENABLED');process.exit(0);
 }
 if(process.env.R2_SECRET_FAILURE==='true'){console.error('private-marker-do-not-log');process.exit(1);}
 console.log(process.env.R2_SECRET_STATE || 'ENABLED');process.exit(0);
}
if(process.argv.slice(2,5).join(' ')==='run services describe') {
 const dir=fs.readdirSync('.local/gcp').find(name=>name.startsWith('deployment.'));
 const file=path.join('.local/gcp',dir,'config.json');
 fs.writeFileSync(process.env.OBSERVED,JSON.stringify({config:JSON.parse(fs.readFileSync(file,'utf8')),mode:fs.statSync(file).mode&0o777}));
 process.exit(42);
}
process.exit(91);
`, {mode: 0o700});
    const result = spawnSync('bash', ['scripts/gcp/deploy-dev.sh', '--config', configPath, ...args], {
      cwd: root, encoding: 'utf8', timeout: 10000, env: {...process.env, PATH: bin + ':' + process.env.PATH, OBSERVED: observed, ...environment}
    });
    await action({root, result, observed});
    assert.equal(await readFile(configPath, 'utf8'), original, 'Stored config must remain byte-identical.');
    assert.deepEqual((await readdir(local)).sort(), ['config with spaces.json'], 'Private deployment staging must be removed.');
  } finally { await rm(root, {recursive: true, force: true}); }
}

test('Cloud Shell enables the existing Google secret without editing a legacy config or reading its payload', async () => {
  for (const enabled of [false, true]) await deploymentProbe(config, enabled ? ['--google-geocoding'] : [], async ({root, result, observed}) => {
    assert.equal(result.status, 42, result.stderr);
    const effective = JSON.parse(await readFile(observed, 'utf8'));
    assert.equal(effective.mode, 0o600);
    assert.deepEqual(effective.config, enabled ? {...config, googleGeocodingSecret: 'otthonra-geocoding-dev'} : config);
    const calls = (await readFile(join(root, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].slice(0, 4), ['run', 'services', 'describe', config.serviceName]);
    const built = service({config: effective.config});
    const google = built.spec.template.spec.containers[0].env.filter(item => item.name === 'Geocoding__Google__ApiKey');
    assert.deepEqual(google, enabled ? [{name: 'Geocoding__Google__ApiKey', valueFrom: {secretKeyRef: {name: 'otthonra-geocoding-dev', key: 'latest'}}}] : []);
  });
});

test('SES opt-in enables only a complete private manifest and preserves R2/geocoding independently', async () => {
  for (const args of [['--ses-email'], ['--ses-email', '--google-geocoding', '--r2-images']])
    await deploymentProbe({...config, ...sesConfig, emailEnabled: false}, args, async ({root, result, observed}) => {
      assert.equal(result.status, 42, result.stderr);
      const effective = JSON.parse(await readFile(observed, 'utf8'));
      assert.equal(effective.mode, 0o600);
      assert.deepEqual(effective.config, {...config, ...sesConfig,
        ...(args.includes('--r2-images') ? DEV_PROPERTY_IMAGES : {}),
        ...(args.includes('--google-geocoding') ? {googleGeocodingSecret: 'otthonra-geocoding-dev'} : {})});
      const calls = (await readFile(join(root, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
      const selectors = calls.filter(call => call[0] === 'secrets').map(call => call[call.indexOf('--secret') + 1]);
      assert.deepEqual(selectors, [...(args.includes('--r2-images') ? [DEV_PROPERTY_IMAGES.propertyImagesAccessKeySecret, DEV_PROPERTY_IMAGES.propertyImagesSecretKeySecret] : []),
        DEV_SES_EMAIL.emailAccessKeySecret, DEV_SES_EMAIL.emailSecretKeySecret]);
      assert.equal(calls.at(-1)[0], 'run');
      assert.doesNotMatch(JSON.stringify(calls), /versions","access/);
    });
});

test('SES is disabled by default, explicit persisted opt-in is retained and a disabled configuration reads no SES secrets', async () => {
  for (const emailEnabled of [false, true]) await deploymentProbe({...config, ...sesConfig, emailEnabled}, [], async ({root, result, observed}) => {
    assert.equal(result.status, 42, result.stderr);
    assert.equal(JSON.parse(await readFile(observed, 'utf8')).config.emailEnabled, emailEnabled);
    const calls = (await readFile(join(root, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(calls.filter(call => call[0] === 'secrets').length, emailEnabled ? 2 : 0);
  });
  for (const manifest of [config, {...config, ...sesConfig, emailEnabled: false}, {...config, ...sesConfig, emailEnabled: false, emailDevRecipient: 'tester@lakaspiac.com'}]) {
    const env = service({config: manifest}).spec.template.spec.containers[0].env.filter(item => item.name.startsWith('Email__'));
    assert.deepEqual(env, [{name: 'Email__Enabled', value: 'false'}]);
  }
});

test('SES incomplete or unsafe config stops before any cloud action without echoing supplied credentials', async () => {
  for (const manifest of [config, {...config, emailEnabled: true}, {...config, ...sesConfig, emailAllowedRecipients: []},
    {...config, ...sesConfig, emailPublicOrigin: 'https://attacker.invalid'},
    {...config, ...sesConfig, emailDevRecipient: 'not-allowed@lakaspiac.com'},
    {...config, ...sesConfig, emailAccessKeyId: 'private-ses-marker-do-not-log'},
    {...config, ...sesConfig, emailSecretKeySecret: 'private-ses-marker-do-not-log'}])
    await deploymentProbe(manifest, ['--ses-email'], async ({root, result}) => {
      assert.notEqual(result.status, 0);
      assert.doesNotMatch(result.stdout + result.stderr, /private-ses-marker-do-not-log/);
      await assert.rejects(readFile(join(root, 'calls.jsonl')), {code: 'ENOENT'});
    });
});

test('SES inaccessible or disabled latest secrets fail metadata-only preflight before any release change', async () => {
  for (const environment of [{SES_SECRET_FAILURE: 'true'}, {SES_SECRET_STATE: 'DISABLED'}, {SES_SECRET_STATE: 'DESTROYED'}])
    await deploymentProbe({...config, ...sesConfig}, [], async ({root, result, observed}) => {
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /SES email.*(?:preflight|enabled latest version)/);
      assert.doesNotMatch(result.stdout + result.stderr, /private-ses-marker-do-not-log/);
      const calls = (await readFile(join(root, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].slice(0, 3), ['secrets', 'versions', 'describe']);
      await assert.rejects(readFile(observed), {code: 'ENOENT'});
    }, environment);
});

test('SES settings and credential references reach only the API, never Hosting, SQL proxy or database initializer', () => {
  const enabled = {...config, ...sesConfig, ...DEV_PROPERTY_IMAGES, googleGeocodingSecret: 'otthonra-geocoding-dev', emailDevRecipient: 'tester@lakaspiac.com'};
  const [api, proxy] = service({config: enabled}).spec.template.spec.containers;
  const env = Object.fromEntries(api.env.filter(item => item.name.startsWith('Email__')).map(item => [item.name, item]));
  for (const [name, value] of Object.entries({Enabled: 'true', Region: 'eu-central-1', FromAddress: sesConfig.emailFromAddress,
    FromName: sesConfig.emailFromName, PublicOrigin: sesConfig.emailPublicOrigin, AllowedRecipients: 'tester@lakaspiac.com', DevRecipient: 'tester@lakaspiac.com'}))
    assert.equal(env[`Email__${name}`].value, value);
  assert.deepEqual(env.Email__AccessKeyId, {name: 'Email__AccessKeyId', valueFrom: {secretKeyRef: {name: DEV_SES_EMAIL.emailAccessKeySecret, key: 'latest'}}});
  assert.deepEqual(env.Email__SecretAccessKey, {name: 'Email__SecretAccessKey', valueFrom: {secretKeyRef: {name: DEV_SES_EMAIL.emailSecretKeySecret, key: 'latest'}}});
  assert.equal(proxy.env, undefined);
  const existingJob = {kind: 'Job', metadata: {...existingService.metadata, name: 'otthonra-initialize-dev'},
    spec: {template: {spec: {template: {spec: {serviceAccountName: config.runtimeServiceAccount}}}}}};
  const job = buildInitializerJob({...input, config: enabled, existingJob});
  assert.equal(job.spec.template.spec.template.spec.containers[0].env.filter(item => item.name.startsWith('Email__')).length, 0);
});

test('a previously explicit Google binding is retained without the new flag', async () => {
  const explicit = {...config, googleGeocodingSecret: 'otthonra-geocoding-dev'};
  await deploymentProbe(explicit, [], async ({result, observed}) => {
    assert.equal(result.status, 42, result.stderr);
    assert.deepEqual(JSON.parse(await readFile(observed, 'utf8')).config, explicit);
  });
});

test('the Google opt-in cannot repair an untrusted config by hiding an invalid secret or credential field', async () => {
  for (const invalid of [{...config, googleGeocodingSecret: 'otthonra-geocoding-prod'}, {...config, apiKey: 'private-test-marker-never-log'}])
    await deploymentProbe(invalid, ['--google-geocoding'], async ({root, result}) => {
      assert.notEqual(result.status, 0);
      assert.doesNotMatch(result.stdout + result.stderr, /private-test-marker-never-log/);
      await assert.rejects(readFile(join(root, 'calls.jsonl')), {code: 'ENOENT'});
    });
});

test('the Actions deploy command uses the checked default without changing GCP_DEV_CONFIG', async () => {
  const workflow = await readFile(new URL('../.github/workflows/deploy-dev.yml', import.meta.url), 'utf8');
  assert.match(workflow, /use_google_geocoding:\s+description:[^\n]+\s+type: boolean\s+default: true/);
  assert.match(workflow, /use_r2_images:\s+description:[^\n]+\s+type: boolean\s+default: true/);
  assert.match(workflow, /use_ses_email:\s+description:[^\n]+\s+type: boolean\s+default: true/);
  assert.match(workflow, /test_emails:\s+description: 'Test emails'\s+type: boolean\s+default: false/);
  const step = workflow.split('- name: Build and deploy the test API and frontend')[1].split('\n      - name:')[0];
  assert.match(step, /USE_GOOGLE_GEOCODING: \$\{\{ inputs\.use_google_geocoding \}\}/);
  assert.match(step, /USE_R2_IMAGES: \$\{\{ inputs\.use_r2_images \}\}/);
  assert.match(step, /USE_SES_EMAIL: \$\{\{ inputs\.use_ses_email \}\}/);
  const command = step.split('run: |\n')[1].split('\n').map(line => line.startsWith('          ') ? line.slice(10) : line).join('\n');
  const root = await mkdtemp(join(tmpdir(), 'otthonra-actions-geocoding-'));
  try {
    await mkdir(join(root, 'scripts/gcp'), {recursive: true});
    await writeFile(join(root, 'scripts/gcp/deploy-dev.sh'), 'printf "%s\\n" "$@" > observed-args\n');
    for (const enabled of ['true', 'false']) for (const r2Enabled of ['true', 'false']) for (const sesEnabled of ['true', 'false']) for (const testEmails of ['true', 'false']) {
      const result = spawnSync('bash', ['-e', '-c', command], {cwd: root, encoding: 'utf8', timeout: 5000,
        env: {...process.env, USE_GOOGLE_GEOCODING: enabled, USE_R2_IMAGES: r2Enabled, USE_SES_EMAIL: sesEnabled, USE_TEST_EMAILS: testEmails, GCP_DEV_CONFIG: JSON.stringify(config)}});
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual((await readFile(join(root, 'observed-args'), 'utf8')).trim().split('\n'),
        ['--config', '.local/gcp/dev-config.json', ...(enabled === 'true' ? ['--google-geocoding'] : []), ...(r2Enabled === 'true' ? ['--r2-images'] : []), ...(sesEnabled === 'true' ? ['--ses-email'] : []), ...(testEmails === 'true' ? ['--test-emails','--defer-test-emails'] : [])]);
    }
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('R2 opt-in adds fixed known fields privately and preflights both latest secrets without reading payloads', async () => {
  for (const args of [['--r2-images'], ['--google-geocoding', '--r2-images']]) await deploymentProbe(config, args, async ({root, result, observed}) => {
    assert.equal(result.status, 42, result.stderr);
    const effective = JSON.parse(await readFile(observed, 'utf8'));
    assert.equal(effective.mode, 0o600);
    assert.deepEqual(effective.config, {...config, ...DEV_PROPERTY_IMAGES, ...(args.includes('--google-geocoding') ? {googleGeocodingSecret: 'otthonra-geocoding-dev'} : {})});
    const calls = (await readFile(join(root, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(calls.slice(0, 2), Object.values(DEV_PROPERTY_IMAGES).slice(-2).map(secret =>
      ['secrets', 'versions', 'describe', 'latest', '--secret', secret, '--project', config.projectId, '--format=value(state)']));
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[2].slice(0, 4), ['run', 'services', 'describe', config.serviceName]);
    assert.doesNotMatch(JSON.stringify(calls), /versions","access/);
  });
});

test('explicit known R2 config remains enabled without the new checkbox or command flag', async () => {
  await deploymentProbe({...config, ...DEV_PROPERTY_IMAGES}, [], async ({result, observed}) => {
    assert.equal(result.status, 42, result.stderr);
    assert.deepEqual(JSON.parse(await readFile(observed, 'utf8')).config, {...config, ...DEV_PROPERTY_IMAGES});
  });
});

test('missing, inaccessible or disabled R2 latest secrets stop before any release change without printing diagnostics', async () => {
  for (const environment of [{R2_SECRET_FAILURE: 'true'}, {R2_SECRET_STATE: 'DISABLED'}, {R2_SECRET_STATE: 'DESTROYED'}])
    await deploymentProbe(config, ['--r2-images'], async ({root, result, observed}) => {
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /R2 images.*(?:preflight|enabled latest version)/);
      assert.doesNotMatch(result.stdout + result.stderr, /private-marker-do-not-log/);
      const calls = (await readFile(join(root, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].slice(0, 3), ['secrets', 'versions', 'describe']);
      await assert.rejects(readFile(observed), {code: 'ENOENT'});
    }, environment);
});

test('R2 opt-in rejects an untrusted manifest before replacing any invalid R2 selector or credential', async () => {
  for (const invalid of [{...config, ...DEV_PROPERTY_IMAGES, propertyImagesBucket: 'lakaspiac-images-prod'},
    {...config, propertyImagesBucket: DEV_PROPERTY_IMAGES.propertyImagesBucket},
    {...config, propertyImagesSecretAccessKey: 'private-marker-do-not-log'}])
    await deploymentProbe(invalid, ['--r2-images'], async ({root, result}) => {
      assert.notEqual(result.status, 0);
      assert.doesNotMatch(result.stdout + result.stderr, /private-marker-do-not-log/);
      await assert.rejects(readFile(join(root, 'calls.jsonl')), {code: 'ENOENT'});
    });
});

test('R2 uses exact server-only configuration and Secret Manager references on the API and legacy-image initializer', () => {
  const enabled = {...config, ...DEV_PROPERTY_IMAGES};
  const value = service({config: enabled});
  const [api, proxy] = value.spec.template.spec.containers;
  const env = Object.fromEntries(api.env.map(item => [item.name, item]));
  for (const [name, expected] of Object.entries({Enabled: 'true', Endpoint: DEV_PROPERTY_IMAGES.propertyImagesEndpoint,
    Bucket: DEV_PROPERTY_IMAGES.propertyImagesBucket, PublicBaseUrl: DEV_PROPERTY_IMAGES.propertyImagesPublicBaseUrl}))
    assert.equal(env[`PropertyImages__${name}`].value, expected);
  assert.deepEqual(env.PropertyImages__AccessKeyId.valueFrom, {secretKeyRef: {name: DEV_PROPERTY_IMAGES.propertyImagesAccessKeySecret, key: 'latest'}});
  assert.deepEqual(env.PropertyImages__SecretAccessKey.valueFrom, {secretKeyRef: {name: DEV_PROPERTY_IMAGES.propertyImagesSecretKeySecret, key: 'latest'}});
  assert.equal(env.PropertyImages__AccessKeyId.value, undefined);
  assert.equal(env.PropertyImages__SecretAccessKey.value, undefined);
  assert.equal(proxy.env, undefined);
  const existingJob = {kind: 'Job', metadata: {...existingService.metadata, name: 'otthonra-initialize-dev'},
    spec: {template: {spec: {template: {spec: {serviceAccountName: config.runtimeServiceAccount}}}}}};
  const job = buildInitializerJob({...input, config: enabled, existingJob});
  assert.deepEqual(job.spec.template.spec.template.spec.containers[0].env.filter(item => item.name.startsWith('PropertyImages__')),
    api.env.filter(item => item.name.startsWith('PropertyImages__')));
  const disabled = service().spec.template.spec.containers[0].env.filter(item => item.name.startsWith('PropertyImages__'));
  assert.deepEqual(disabled, [{name: 'PropertyImages__Enabled', value: 'false'}]);
});

test('the API waits for the pinned proxy and uses its private loopback TCP endpoint with no integrated Unix mount', () => {
  const value = service();
  const template = value.spec.template;
  const [api, proxy] = template.spec.containers;
  assert.equal(api.name, 'api'); assert.equal(api.image, imageDigest);
  assert.deepEqual(api.ports, [{name: 'http1', containerPort: 8080}]);
  assert.equal(proxy.name, 'cloud-sql-proxy');
  assert.equal(proxy.image, SQL_PROXY_IMAGE);
  assert.equal(proxy.image, 'gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.26.3');
  assert.ok(proxy.args.includes('--address=127.0.0.1'));
  assert.ok(proxy.args.includes('--port=3306'));
  assert.ok(proxy.args.includes('--lazy-refresh'));
  assert.equal(proxy.args.at(-1), config.connectionName);
  assert.ok(!proxy.args.some(arg => /unix-socket|credentials-file|auto-iam-authn|private-ip/.test(arg)));
  assert.equal(proxy.ports, undefined);
  assert.equal(proxy.env, undefined);
  assert.deepEqual(JSON.parse(template.metadata.annotations['run.googleapis.com/container-dependencies']), {api: ['cloud-sql-proxy']});
  assert.equal(template.metadata.annotations['run.googleapis.com/cloudsql-instances'], undefined);
  assert.equal(template.spec.volumes, undefined);
  assert.equal(api.volumeMounts, undefined);
});

test('both startup probes and resource bounds remain explicit and a failed database cannot be masked by the proxy health check', () => {
  const value = service(), template = value.spec.template;
  const [api, proxy] = template.spec.containers;
  assert.deepEqual(api.startupProbe.httpGet, {path: '/api/health', port: 8080});
  assert.deepEqual(proxy.startupProbe.httpGet, {path: '/startup', port: 9090});
  assert.ok(proxy.args.includes('--health-check'));
  assert.ok(proxy.args.includes('--http-address=0.0.0.0'));
  assert.ok(proxy.args.includes('--http-port=9090'));
  assert.equal(template.metadata.annotations['run.googleapis.com/execution-environment'], 'gen2');
  assert.equal(value.metadata.annotations['run.googleapis.com/minScale'], '0');
  assert.equal(value.metadata.annotations['run.googleapis.com/maxScale'], '2');
  assert.equal(template.metadata.annotations['autoscaling.knative.dev/maxScale'], '2');
  assert.equal(template.spec.containerConcurrency, 20);
  assert.equal(template.spec.timeoutSeconds, 60);
  for (const container of [api, proxy]) {
    assert.deepEqual(container.resources.limits, {cpu: '1000m', memory: '512Mi'});
    assert.equal(container.startupProbe.periodSeconds, 1, 'Ready state must be checked every second for both dependent containers.');
    assert.equal(container.startupProbe.timeoutSeconds, 1, 'Cloud Run probe timeout must fit within its polling interval.');
    assert.ok(container.startupProbe.timeoutSeconds <= container.startupProbe.periodSeconds);
    assert.equal(container.startupProbe.failureThreshold, 240, 'Faster polling must retain the existing four-minute startup allowance.');
    assert.equal(container.startupProbe.periodSeconds * container.startupProbe.failureThreshold, 240);
  }
});

test('only secret references enter the API environment and runtime permissions remain on the existing account', () => {
  const value = service(), template = value.spec.template;
  assert.equal(template.spec.serviceAccountName, config.runtimeServiceAccount);
  const env = Object.fromEntries(template.spec.containers[0].env.map(item => [item.name, item]));
  assert.equal(env.ASPNETCORE_ENVIRONMENT.value, 'Production');
  assert.equal(env.Deployment__Environment.value, 'test');
  assert.equal(env.Database__InitializationMode.value, 'deployment');
  assert.equal(env.Database__Initialize.value, 'false');
  assert.equal(env.Database__DeploymentId.value, config.serviceName + '-' + input.revisionSuffix);
  assert.equal(env.Database__DeploymentImage.value, 'sha256:' + 'a'.repeat(64));
  assert.equal(env.Database__DeploymentRequestedAt.value, input.deploymentRequestedAt);
  assert.equal(env.Database__StartSqlProxy, undefined, 'Only the deployment job starts the bundled proxy.');
  assert.equal(env.Database__SeedDemo.value, 'false');
  assert.equal(env.Database__SeedTestFixtures.value, 'true');
  assert.equal(env.Scheduler__Audience.value, `https://${config.serviceName}-${config.projectNumber}.${config.region}.run.app`);
  assert.equal(env.Scheduler__ServiceAccountEmail.value, `otthonra-refunds-dev@${config.projectId}.iam.gserviceaccount.com`);
  assert.equal(env.Credits__EnableDemoTopup.value, 'true');
  assert.equal(env.Cors__Origins__0.value, `https://${config.siteId}.web.app`);
  assert.deepEqual(env.ConnectionStrings__MySql.valueFrom, {secretKeyRef: {name: config.mysqlSecret, key: 'latest'}});
  assert.deepEqual(env.Jwt__Key.valueFrom, {secretKeyRef: {name: config.jwtSecret, key: 'latest'}});
  assert.equal(env.ConnectionStrings__MySql.value, undefined);
  assert.equal(env.Jwt__Key.value, undefined);
  assert.equal(env.Geocoding__Google__ApiKey, undefined);
  assert.equal(env.Geocoding__EnableTestGeocoder, undefined);
  assert.equal(value.status, undefined);
});

test('Google geocoding is opt-in and binds only a server-side Secret Manager reference', () => {
  const value = service({config: {...config, googleGeocodingSecret: 'otthonra-geocoding-dev'}});
  const [api, proxy] = value.spec.template.spec.containers;
  const google = api.env.filter(item => item.name === 'Geocoding__Google__ApiKey');
  assert.deepEqual(google, [{name: 'Geocoding__Google__ApiKey', valueFrom: {secretKeyRef: {name: 'otthonra-geocoding-dev', key: 'latest'}}}]);
  assert.equal(google[0].value, undefined);
  assert.equal(proxy.env, undefined);
  assert.equal(JSON.stringify(value).includes('googleGeocodingSecret'), false);
  for (const secret of ['', null, 1, true, {}, 'AIza-private-google-key', 'otthonra-geocoding-prod', 'projects/another/secrets/otthonra-geocoding-dev', 'otthonra-geocoding-dev:latest']) {
    assert.throws(() => service({config: {...config, googleGeocodingSecret: secret}}), /googleGeocodingSecret/);
  }
});

test('replacing the service keeps Firebase revision tags while routing normal traffic to the new revision', () => {
  const prior = structuredClone(existingService);
  prior.spec.traffic.push({tag: 'fh-old-release', revisionName: config.serviceName + '-00002-abc', percent: 20, url: 'ignored-server-field'});
  const value = service({existingService: prior});
  assert.deepEqual(value.spec.traffic, [
    {latestRevision: true, percent: 100},
    {tag: 'fh-old-release', revisionName: config.serviceName + '-00002-abc', percent: 0}
  ]);
  assert.equal(prior.spec.traffic[1].percent, 20);
  assert.equal(JSON.stringify(value).includes('ignored-server-field'), false);
});

test('foreign resources, mutable images and invalid revisions cannot produce a deployable spec', () => {
  for (const change of [{serviceName: 'otthonra-api-prod'}, {region: 'us-central1'}, {runtimeServiceAccount: config.deployServiceAccount}, {connectionName: 'another-project:europe-west1:otthonra-mysql-dev'}]) {
    assert.throws(() => service({config: {...config, ...change}}));
  }
  for (const path of ['metadata.name', 'metadata.namespace', 'metadata.labels.environment', 'metadata.labels.cloud.googleapis.com/location']) {
    const prior = structuredClone(existingService);
    if (path === 'metadata.labels.cloud.googleapis.com/location') prior.metadata.labels['cloud.googleapis.com/location'] = 'us-central1';
    else {const keys=path.split('.');let node=prior;for(const key of keys.slice(0,-1))node=node[key];node[keys.at(-1)]='foreign';}
    assert.throws(() => service({existingService: prior}));
  }
  for (const image of [imageDigest.replace('otthonra-dev/', 'otthonra-prod/'), imageDigest.replace('ingatlan-513620/', 'different-project/'), imageDigest.replace('@sha256:'+'a'.repeat(64), ':latest'), imageDigest+';echo unsafe']) {
    assert.throws(() => service({imageDigest: image}));
  }
  for (const suffix of ['', '../other-service', 'A'.repeat(10), 'dev-'+'a'.repeat(60)]) assert.throws(() => service({revisionSuffix: suffix}));
});

test('foreign, duplicate or unresolved tagged revisions are rejected instead of overwriting traffic', () => {
  for (const extra of [
    [{tag: 'fh-release', revisionName: 'otthonra-api-prod-00001-abc'}],
    [{tag: 'fh-release', revisionName: config.serviceName+'-00001-abc'}, {tag: 'fh-release', latestRevision: true}],
    [{tag: 'fh-release'}]
  ]) {
    const prior = structuredClone(existingService); prior.spec.traffic.push(...extra);
    assert.throws(() => service({existingService: prior}));
  }
});


test('test emails are deployment-only and unchecked explicitly clears an older enabled selection',async()=>{
 const configured={...config,...sesConfig,emailDevRecipient:'tester@lakaspiac.com',emailTestScenarios:true};
 for(const selected of [false,true])await deploymentProbe(configured,selected?['--test-emails','--defer-test-emails']:[],async({result,observed})=>{assert.equal(result.status,42,result.stderr);assert.equal(JSON.parse(await readFile(observed,'utf8')).config.emailTestScenarios,selected);});
 for(const manifest of [config,{...config,...sesConfig},{...configured,emailEnabled:false}])await deploymentProbe(manifest,['--test-emails'],async({root,result})=>{assert.notEqual(result.status,0);assert.match(result.stderr,/Test emails require/);await assert.rejects(readFile(join(root,'calls.jsonl')),{code:'ENOENT'});});
});
test('only the serving API receives the timed-test switch and deployment identity, never the initializer',()=>{
 const enabled={...config,...sesConfig,emailDevRecipient:'tester@lakaspiac.com',emailTestScenarios:true},api=service({config:enabled}),env=Object.fromEntries(api.spec.template.spec.containers[0].env.map(item=>[item.name,item.value]));assert.equal(env.EmailTestScenarios__Enabled,'true');assert.equal(env.EmailTestScenarios__ServiceAccountEmail,config.deployServiceAccount);
 const job={kind:'Job',metadata:{name:'otthonra-initialize-dev',namespace:config.projectNumber,labels:{app:'otthonra',environment:'dev','managed-by':'otthonra-bootstrap','cloud.googleapis.com/location':config.region}},spec:{template:{spec:{template:{spec:{serviceAccountName:config.runtimeServiceAccount}}}}}},initializer=buildInitializerJob({...input,config:enabled,existingJob:job});assert.equal(initializer.spec.template.spec.template.spec.containers[0].env.some(item=>item.name.startsWith('Email')),false);
 const disabled=Object.fromEntries(service().spec.template.spec.containers[0].env.map(item=>[item.name,item.value]));assert.equal(disabled.EmailTestScenarios__Enabled,'false');assert.equal(disabled.EmailTestScenarios__ServiceAccountEmail,undefined);
});
test('workflow obtains a fresh direct-WIF ID token only after verified deployment and passes it only via environment',async()=>{
 const workflow=await readFile(new URL('../.github/workflows/deploy-dev.yml',import.meta.url),'utf8'),deploy=workflow.indexOf('- name: Build and deploy'),late=workflow.indexOf('- name: Obtain a fresh Google identity token');assert.ok(late>deploy);const step=workflow.slice(late);assert.match(step,/token_format: id_token/);assert.match(step,/id_token_audience: \$\{\{ steps\.deploy\.outputs\.test_email_audience \}\}/);assert.match(step,/id_token_include_email: true/);assert.match(step,/EMAIL_TEST_SCENARIOS_ID_TOKEN: \$\{\{ steps\.test_email_auth\.outputs\.id_token \}\}/);assert.doesNotMatch(step,/--impersonate-service-account|--token|print-identity-token/);
 const script=await readFile(new URL('../scripts/gcp/deploy-dev.sh',import.meta.url),'utf8');assert.ok(script.indexOf('run-test-emails.mjs --preflight')<script.indexOf('gcloud run jobs replace'));assert.ok(script.indexOf('run-test-emails.mjs --record')>script.indexOf('verify-dev.mjs --hosting'));assert.match(script,/if "\$test_emails" && ! "\$defer_test_emails"/);
});
