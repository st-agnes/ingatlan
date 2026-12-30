/** One deployment-scoped TEST email run, after API and Hosting verification. */
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {appendFile, chmod, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readDevConfig, validateDevConfig} from './prepare-site.mjs';

const execute = promisify(execFile);
const pause = milliseconds => new Promise(done => setTimeout(done, milliseconds));
const countNames = ['notifications', 'sent', 'pending', 'suppressed', 'failed'];
const tokenPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
export const MAX_TEST_EMAIL_WAIT_MS = 70000;
export const TEST_EMAIL_ARM_TIMEOUT_MS = 30000;
export const TEST_EMAIL_PROCESS_TIMEOUT_MS = 55000;

function enabledConfig(input) {
  const config = validateDevConfig(input);
  if (config.emailTestScenarios !== true) throw new Error('Test emails require an explicit enabled deployment.');
  return config;
}

export function testEmailTarget(input, deploymentId) {
  const config = enabledConfig(input);
  if (typeof deploymentId !== 'string' || deploymentId.length > 63
      || !new RegExp(`^${config.serviceName}-[a-z](?:[a-z0-9-]*[a-z0-9])?$`).test(deploymentId))
    throw new Error('An exact TEST serving revision is required for test emails.');
  const origin = `https://${config.serviceName}-${config.projectNumber}.${config.region}.run.app`;
  return {version: 1, apiOrigin: origin, audience: origin, deploymentId, serviceAccountEmail: config.deployServiceAccount};
}

export function validateTestEmailTarget(config, value) {
  const expected = testEmailTarget(config, value?.deploymentId);
  if (!value || Object.keys(value).length !== Object.keys(expected).length
      || Object.entries(expected).some(([key, item]) => value[key] !== item))
    throw new Error('Test email target metadata does not match this validated TEST deployment.');
  return expected;
}

function identityToken(value) {
  if (typeof value !== 'string' || value.length > 16384 || !tokenPattern.test(value))
    throw new Error('A fresh Google service-account identity token is required for test emails.');
  return value;
}

export async function mintTestEmailIdentityToken(input, {execFileImpl = execute} = {}) {
  const config = enabledConfig(input), audience = `https://${config.serviceName}-${config.projectNumber}.${config.region}.run.app`;
  try {
    const result = await execFileImpl('gcloud', ['auth', 'print-identity-token',
      `--impersonate-service-account=${config.deployServiceAccount}`, `--audiences=${audience}`, '--include-email', '--quiet'],
    {timeout: 20000, maxBuffer: 32768, encoding: 'utf8'});
    return identityToken(result.stdout.trim());
  } catch {
    throw new Error('A Google service-account identity token could not be obtained. Use the supported GitHub TEST deployment workflow; no IAM permissions were changed.');
  }
}

function operationReceipt(value, deploymentId) {
  const dueAt = value?.dueAt;
  if (value?.deploymentId !== deploymentId || value.armed !== true || typeof value.completed !== 'boolean'
      || typeof dueAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,7})?Z$/.test(dueAt)
      || !Number.isFinite(Date.parse(dueAt)) || !['armed', 'completed', 'waiting', 'delivery-pending', 'source-unavailable'].includes(value.phase)
      || !value.counts || countNames.some(key => !Number.isSafeInteger(value.counts[key]) || value.counts[key] < 0 || value.counts[key] > 10000)
      || Object.keys(value.counts).some(key => !countNames.includes(key)))
    throw new Error('The test email response does not confirm the requested serving revision.');
  if (value.completed !== (value.phase === 'completed') || value.completed && (value.counts.pending !== 0 || value.counts.failed !== 0))
    throw new Error('The test email completion receipt is inconsistent.');
  return {deploymentId, dueAt, phase: value.phase, armed: true, completed: value.completed,
    counts: Object.fromEntries(countNames.map(key => [key, value.counts[key]]))};
}

export async function runTestEmails({config, target, token, fetchImpl = fetch, wait = pause, now = Date.now, log = console.log,
  timeoutSignal = milliseconds => AbortSignal.timeout(milliseconds)} = {}) {
  target = validateTestEmailTarget(config, target);
  token = identityToken(token);
  const post = async action => {
    let response;
    try {
      response = await fetchImpl(new URL(`/internal/test/email-scenarios/${action}`, target.apiOrigin), {
        method: 'POST', redirect: 'error', cache: 'no-store',
        signal: timeoutSignal(action === 'process' ? TEST_EMAIL_PROCESS_TIMEOUT_MS : TEST_EMAIL_ARM_TIMEOUT_MS),
        headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Cache-Control': 'no-store'},
        body: JSON.stringify({deploymentId: target.deploymentId})
      });
    } catch { throw new Error(`Test email ${action} request failed; its outcome is unknown. It was not retried.`); }
    if (response.status !== 200) throw new Error(`Test email ${action} failed (HTTP ${response.status}); it was not retried.`);
    let value;
    try { value = await response.json(); } catch { throw new Error('The test email response is not a valid completion receipt.'); }
    return operationReceipt(value, target.deploymentId);
  };
  const armed = await post('arm');
  if (armed.completed) {
    log('This TEST revision already completed its one-off email scenarios.');
    return armed;
  }
  if (armed.phase !== 'armed') throw new Error('The TEST revision did not acknowledge an armed email scenario run.');
  const delay = Math.max(0, Date.parse(armed.dueAt) + 5000 - now());
  if (!Number.isFinite(delay) || delay > MAX_TEST_EMAIL_WAIT_MS)
    throw new Error('The test email due time is outside the bounded post-deployment window.');
  if (delay > 0) { log('The TEST email scenarios are armed; waiting once for their due time.'); await wait(delay); }
  const result = await post('process');
  if (result.dueAt !== armed.dueAt || !result.completed)
    throw new Error(`The TEST email scenarios did not complete (${result.phase}); no process request was retried.`);
  log(`TEST email scenarios completed: ${countNames.map(key => `${key}=${result.counts[key]}`).join(', ')}.`);
  return result;
}

async function main() {
  const [mode, configPath, value, output, ...extra] = process.argv.slice(2);
  if (!configPath || extra.length || !['--preflight', '--record', '--run'].includes(mode)
      || mode === '--preflight' && (value !== undefined || output !== undefined)
      || mode === '--record' && (!value || !output)
      || mode === '--run' && (!value || output !== undefined))
    throw new Error('Usage: node run-test-emails.mjs --preflight CONFIG | --record CONFIG REVISION METADATA | --run CONFIG METADATA');
  const config = enabledConfig(await readDevConfig(configPath));
  if (mode === '--preflight') {
    await mintTestEmailIdentityToken(config);
    console.log('Google service-account identity-token capability is ready for this TEST deployment.');
    return;
  }
  if (mode === '--record') {
    const target = testEmailTarget(config, value);
    await writeFile(output, JSON.stringify(target) + '\n', {mode: 0o600}); await chmod(output, 0o600);
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT,
      `test_email_audience=${target.audience}\ntest_email_api_origin=${target.apiOrigin}\ntest_email_deployment_id=${target.deploymentId}\n`);
    return;
  }
  const target = validateTestEmailTarget(config, JSON.parse(await readFile(value, 'utf8')));
  if (process.env.GITHUB_ACTIONS === 'true' && !Object.hasOwn(process.env, 'EMAIL_TEST_SCENARIOS_ID_TOKEN'))
    throw new Error('The verified workflow must provide its fresh Google identity token.');
  const token = Object.hasOwn(process.env, 'EMAIL_TEST_SCENARIOS_ID_TOKEN')
    ? identityToken(process.env.EMAIL_TEST_SCENARIOS_ID_TOKEN) : await mintTestEmailIdentityToken(config);
  await runTestEmails({config, target, token});
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
