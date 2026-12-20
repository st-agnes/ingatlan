/** TEST-only, bounded database preparation before any API revision is replaced. */
import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readDevConfig, validateDevConfig} from './prepare-site.mjs';

export const INITIALIZER_JOB = 'otthonra-initialize-dev';
const labels = {app: 'otthonra', environment: 'dev', 'managed-by': 'otthonra-bootstrap'};

export function initializationTarget({config, imageDigest, revisionSuffix, deploymentRequestedAt}) {
  config = validateDevConfig(config);
  const prefix = `${config.region}-docker.pkg.dev/${config.projectId}/${config.registry}/otthonra-api@sha256:`;
  if (typeof imageDigest !== 'string' || !imageDigest.startsWith(prefix)
      || !/^[0-9a-f]{64}$/.test(imageDigest.slice(prefix.length)))
    throw new Error('Only a digest-pinned image in this project’s test registry may be deployed.');
  const deploymentId = `${config.serviceName}-${revisionSuffix}`;
  if (typeof revisionSuffix !== 'string' || !/^[a-z](?:[a-z0-9-]*[a-z0-9])?$/.test(revisionSuffix)
      || deploymentId.length > 63) throw new Error('Invalid test revision suffix.');
  if (typeof deploymentRequestedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(deploymentRequestedAt)
      || !Number.isFinite(Date.parse(deploymentRequestedAt)) || new Date(deploymentRequestedAt).toISOString() !== deploymentRequestedAt)
    throw new Error('An explicit UTC deployment request timestamp is required.');
  return {config, deploymentId, deploymentImage: imageDigest.slice(imageDigest.indexOf('@') + 1), deploymentRequestedAt};
}

export function assertOwnedInitializer(config, job) {
  config = validateDevConfig(config);
  const metadata = job?.metadata;
  if (job?.kind !== 'Job' || metadata?.name !== INITIALIZER_JOB || String(metadata.namespace) !== config.projectNumber
      || metadata.labels?.['cloud.googleapis.com/location'] !== config.region
      || Object.entries(labels).some(([name, value]) => metadata.labels?.[name] !== value)
      || job.spec?.template?.spec?.template?.spec?.serviceAccountName !== config.runtimeServiceAccount)
    throw new Error('Only this project’s bootstrap-managed test initializer job may be replaced.');
}

export function initializationEnvironment(target, initialize) {
  return [
    {name: 'Database__InitializationMode', value: 'deployment'},
    {name: 'Database__Initialize', value: String(initialize)},
    {name: 'Database__DeploymentId', value: target.deploymentId},
    {name: 'Database__DeploymentImage', value: target.deploymentImage},
    {name: 'Database__DeploymentRequestedAt', value: target.deploymentRequestedAt}
  ];
}

export function buildInitializerJob(input) {
  const target = initializationTarget(input), {config} = target;
  assertOwnedInitializer(config, input.existingJob);
  const secret = (name, secretName) => ({name, valueFrom: {secretKeyRef: {name: secretName, key: 'latest'}}});
  return {
    apiVersion: 'run.googleapis.com/v1', kind: 'Job',
    metadata: {name: INITIALIZER_JOB, namespace: config.projectNumber,
      labels: {...labels, 'cloud.googleapis.com/location': config.region}},
    spec: {template: {metadata: {labels: {...labels}}, spec: {
      taskCount: 1, parallelism: 1,
      template: {spec: {
        serviceAccountName: config.runtimeServiceAccount, timeoutSeconds: 900, maxRetries: 0,
        containers: [{name: 'initializer', image: input.imageDigest,
          command: ['dotnet'], args: ['Otthonra.Api.dll', '--initialize-database'],
          resources: {limits: {cpu: '1000m', memory: '1Gi'}},
          env: [
            {name: 'ASPNETCORE_ENVIRONMENT', value: 'Production'},
            {name: 'Deployment__Environment', value: 'test'},
            ...initializationEnvironment(target, true),
            {name: 'Database__SeedDemo', value: 'false'}, {name: 'Database__SeedTestFixtures', value: 'true'},
            {name: 'Database__StartSqlProxy', value: 'true'},
            {name: 'Database__SqlConnectionName', value: config.connectionName},
            {name: 'Credits__EnableDemoTopup', value: 'true'},
            {name: 'PropertyImages__Enabled', value: String(Boolean(config.propertyImagesBucket))},
            ...(config.propertyImagesBucket ? [
              {name: 'PropertyImages__Endpoint', value: config.propertyImagesEndpoint},
              {name: 'PropertyImages__Bucket', value: config.propertyImagesBucket},
              {name: 'PropertyImages__PublicBaseUrl', value: config.propertyImagesPublicBaseUrl},
              secret('PropertyImages__AccessKeyId', config.propertyImagesAccessKeySecret),
              secret('PropertyImages__SecretAccessKey', config.propertyImagesSecretKeySecret)
            ] : []),
            secret('ConnectionStrings__MySql', config.mysqlSecret), secret('Jwt__Key', config.jwtSecret)
          ]
        }]
      }}
    }}}
  };
}

/** Check this execute command’s immutable execution, never a previous latest execution. */
export function verifyInitializerExecution({config, execution, executionName, imageDigest, revisionSuffix, deploymentRequestedAt}) {
  const target = initializationTarget({config, imageDigest, revisionSuffix, deploymentRequestedAt});
  const metadata = execution?.metadata, spec = execution?.spec, status = execution?.status;
  const task = spec?.template?.spec, containers = task?.containers;
  const container = containers?.[0];
  const env = new Map((container?.env ?? []).map(item => [item.name, item.value]));
  if (typeof executionName !== 'string' || !new RegExp(`^${INITIALIZER_JOB}-[a-z0-9]+$`).test(executionName)
      || execution?.kind !== 'Execution' || metadata?.name !== executionName
      || String(metadata.namespace) !== target.config.projectNumber
      || metadata.labels?.['run.googleapis.com/job'] !== INITIALIZER_JOB
      || metadata.labels?.['cloud.googleapis.com/location'] !== target.config.region
      || spec?.taskCount !== 1 || spec?.parallelism !== 1 || task.serviceAccountName !== target.config.runtimeServiceAccount
      || containers.length !== 1 || container.image !== imageDigest
      || container.args?.join('\0') !== 'Otthonra.Api.dll\0--initialize-database'
      || initializationEnvironment(target, true).some(item => env.get(item.name) !== item.value)
      || !status?.conditions?.some(item => item.type === 'Completed' && item.status === 'True')
      || status.succeededCount !== 1 || (status.failedCount ?? 0) !== 0 || (status.cancelledCount ?? 0) !== 0
      || (status.runningCount ?? 0) !== 0 || !Number.isFinite(Date.parse(status.completionTime))
      || Date.parse(status.completionTime) < Date.parse(deploymentRequestedAt))
    throw new Error('The exact test initializer execution did not successfully complete for this image and deployment. No API revision was replaced.');
  return {completed: true, executionName, deploymentId: target.deploymentId};
}

async function main() {
  const [mode, configPath, existingPath, imageDigest, revisionSuffix, deploymentRequestedAt, output] = process.argv.slice(2);
  if (!['--prepare', '--verify'].includes(mode) || !output || process.argv.length !== 9)
    throw new Error('Usage: node prepare-initializer.mjs --prepare|--verify CONFIG RESOURCE IMAGE_DIGEST REVISION_SUFFIX REQUESTED_AT OUTPUT_OR_EXECUTION_NAME');
  const config = await readDevConfig(configPath), resource = JSON.parse(await readFile(existingPath, 'utf8'));
  if (mode === '--verify') {
    verifyInitializerExecution({config, execution: resource, executionName: output, imageDigest, revisionSuffix, deploymentRequestedAt});
    console.log('The exact test database initializer execution completed successfully.');
  } else {
    const job = buildInitializerJob({config, existingJob: resource, imageDigest, revisionSuffix, deploymentRequestedAt});
    await writeFile(output, JSON.stringify(job, null, 2) + '\n', {mode: 0o600});
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
