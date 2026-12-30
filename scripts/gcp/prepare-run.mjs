/** Test-only Cloud Run service definition with a controlled TCP SQL proxy. */
import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readDevConfig, validateDevConfig} from './prepare-site.mjs';
import {initializationTarget, initializationEnvironment} from './prepare-initializer.mjs';

export const SQL_PROXY_IMAGE = 'gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.26.3';
const ownedLabels = {app: 'otthonra', environment: 'dev', 'managed-by': 'otthonra-bootstrap'};

function existingTraffic(config, existing) {
  const metadata = existing?.metadata;
  if (metadata?.name !== config.serviceName || String(metadata.namespace) !== config.projectNumber
      || metadata.labels?.['cloud.googleapis.com/location'] !== config.region
      || Object.entries(ownedLabels).some(([name, value]) => metadata.labels?.[name] !== value)) {
    throw new Error('Only this project’s bootstrap-managed test service may be replaced.');
  }
  const result = [], seen = new Set();
  for (const item of existing.spec?.traffic ?? []) {
    if (!item.tag) continue;
    if (!/^[a-z](?:[a-z0-9-]*[a-z0-9])?$/.test(item.tag) || item.tag.length > 63 || seen.has(item.tag)) {
      throw new Error('Existing Cloud Run traffic tags are invalid or duplicated.');
    }
    seen.add(item.tag);
    if (item.revisionName) {
      if (!item.revisionName.startsWith(config.serviceName + '-') || item.revisionName.length > 63
          || !/^[a-z0-9-]+$/.test(item.revisionName)) throw new Error('A tagged revision belongs to an unexpected service.');
      result.push({tag: item.tag, revisionName: item.revisionName, percent: 0});
    } else if (item.latestRevision === true) {
      result.push({tag: item.tag, latestRevision: true, percent: 0});
    } else throw new Error('A traffic tag has no supported revision selector.');
  }
  return result;
}

export function buildCloudRunService({config, existingService, imageDigest, revisionSuffix, deploymentRequestedAt}) {
  config = validateDevConfig(config);
  const target = initializationTarget({config, imageDigest, revisionSuffix, deploymentRequestedAt});
  const revisionName = target.deploymentId;
  const tags = existingTraffic(config, existingService);
  const literal = (name, value) => ({name, value});
  const secret = (name, secretName) => ({name, valueFrom: {secretKeyRef: {name: secretName, key: 'latest'}}});
  // Recognize a ready proxy/API on the next second without reducing the old
  // 5 * 48 = 240-second startup allowance. Cloud Run requires timeout <= period.
  const probe = (path, port) => ({httpGet: {path, port}, timeoutSeconds: 1, periodSeconds: 1, failureThreshold: 240});
  return {
    apiVersion: 'serving.knative.dev/v1', kind: 'Service',
    metadata: {
      name: config.serviceName, namespace: config.projectNumber,
      labels: {...ownedLabels, 'cloud.googleapis.com/location': config.region},
      annotations: {'run.googleapis.com/minScale': '0', 'run.googleapis.com/maxScale': '2'}
    },
    spec: {
      template: {
        metadata: {
          name: revisionName, labels: {...ownedLabels},
          annotations: {
            'run.googleapis.com/execution-environment': 'gen2',
            'run.googleapis.com/container-dependencies': JSON.stringify({api: ['cloud-sql-proxy']}),
            'autoscaling.knative.dev/minScale': '0', 'autoscaling.knative.dev/maxScale': '2'
          }
        },
        spec: {
          serviceAccountName: config.runtimeServiceAccount, containerConcurrency: 20, timeoutSeconds: 60,
          containers: [
            {
              name: 'api', image: imageDigest, ports: [{name: 'http1', containerPort: 8080}],
              resources: {limits: {cpu: '1000m', memory: '512Mi'}},
              env: [
                literal('ASPNETCORE_ENVIRONMENT', 'Production'), literal('Deployment__Environment', 'test'),
                ...initializationEnvironment(target, false), literal('Database__SeedDemo', 'false'),
                literal('Database__SeedTestFixtures', 'true'),
                literal('Scheduler__Audience', `https://${config.serviceName}-${config.projectNumber}.${config.region}.run.app`),
                literal('Scheduler__ServiceAccountEmail', `otthonra-refunds-dev@${config.projectId}.iam.gserviceaccount.com`),
                literal('Credits__EnableDemoTopup', 'true'), literal('Cors__Origins__0', `https://${config.siteId}.web.app`),
                secret('ConnectionStrings__MySql', config.mysqlSecret), secret('Jwt__Key', config.jwtSecret),
                literal('Email__Enabled', config.emailEnabled === true ? 'true' : 'false'),
                literal('EmailTestScenarios__Enabled', config.emailTestScenarios === true ? 'true' : 'false'),
                ...(config.emailTestScenarios === true ? [literal('EmailTestScenarios__ServiceAccountEmail', config.deployServiceAccount)] : []),
                ...(config.emailEnabled === true ? [
                  literal('Email__Region', config.emailRegion),
                  literal('Email__FromAddress', config.emailFromAddress),
                  literal('Email__FromName', config.emailFromName),
                  literal('Email__PublicOrigin', config.emailPublicOrigin),
                  literal('Email__AllowedRecipients', config.emailAllowedRecipients.join(',')),
                  ...(config.emailDevRecipient ? [literal('Email__DevRecipient', config.emailDevRecipient)] : []),
                  secret('Email__AccessKeyId', config.emailAccessKeySecret),
                  secret('Email__SecretAccessKey', config.emailSecretKeySecret)
                ] : []),
                literal('PropertyImages__Enabled', config.propertyImagesBucket ? 'true' : 'false'),
                ...(config.propertyImagesBucket ? [
                  literal('PropertyImages__Endpoint', config.propertyImagesEndpoint),
                  literal('PropertyImages__Bucket', config.propertyImagesBucket),
                  literal('PropertyImages__PublicBaseUrl', config.propertyImagesPublicBaseUrl),
                  secret('PropertyImages__AccessKeyId', config.propertyImagesAccessKeySecret),
                  secret('PropertyImages__SecretAccessKey', config.propertyImagesSecretKeySecret)
                ] : []),
                ...(config.googleGeocodingSecret ? [secret('Geocoding__Google__ApiKey', config.googleGeocodingSecret)] : [])
              ],
              startupProbe: probe('/api/health', 8080)
            },
            {
              name: 'cloud-sql-proxy', image: SQL_PROXY_IMAGE,
              args: ['--address=127.0.0.1', '--port=3306', '--structured-logs', '--health-check',
                '--http-address=0.0.0.0', '--http-port=9090', '--lazy-refresh', config.connectionName],
              resources: {limits: {cpu: '1000m', memory: '512Mi'}},
              startupProbe: probe('/startup', 9090)
            }
          ]
        }
      },
      traffic: [{latestRevision: true, percent: 100}, ...tags]
    }
  };
}

async function main() {
  const [configPath, servicePath, imageDigest, revisionSuffix, deploymentRequestedAt, output] = process.argv.slice(2);
  if (!output || process.argv.length !== 8) throw new Error('Usage: node prepare-run.mjs CONFIG EXISTING_SERVICE IMAGE_DIGEST REVISION_SUFFIX REQUESTED_AT OUTPUT');
  const config = await readDevConfig(configPath);
  const existingService = JSON.parse(await readFile(servicePath, 'utf8'));
  const service = buildCloudRunService({config, existingService, imageDigest, revisionSuffix, deploymentRequestedAt});
  await writeFile(output, JSON.stringify(service, null, 2) + '\n', {mode: 0o600});
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
