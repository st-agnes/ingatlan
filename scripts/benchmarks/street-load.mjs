/**
 * Read-only HTTP load against the disposable loopback API. No packages, login,
 * production URL, write, geocoding request or Google credential is accepted.
 *
 * Each virtual typer follows a deterministic, response-independent typing
 * schedule with 80–140ms keys, a 250ms debounce and 700–1400ms think time.
 * There is at most one in-flight request per typer. A busy typer's next demand
 * is counted as skipped, not silently delayed: latency alone must never be
 * interpreted as the capacity to serve all scheduled users.
 */
import {createReadStream} from 'node:fs';
import {writeFile, mkdir} from 'node:fs/promises';
import {createGunzip} from 'node:zlib';
import {createInterface} from 'node:readline';
import {resolve, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';

const DEFAULT_USERS = [10, 50, 100, 300];
const DEFAULT_WORKLOADS = ['hot', 'mixed'];
const LIMIT = 12;
const DEBOUNCE_MS = 250;
const MAX_RESPONSE_CHARS = 256 * 1024;
const KNOWN_CORPUS = [
  {scope:'city', endpoint:'streets', locationId:'city:Debrecen', text:'Hatvan utca'},
  {scope:'city', endpoint:'streets', locationId:'city:Debrecen', text:'Piac utca'},
  {scope:'city', endpoint:'streets', locationId:'city:Budapest', text:'Andrássy út'},
  {scope:'global', endpoint:'locations', text:'Debrecen Hatvan'},
  {scope:'global', endpoint:'locations', text:'Hatvan Debrecen'},
  {scope:'global', endpoint:'locations', text:'Budapest Andrássy'},
  {scope:'global', endpoint:'locations', text:'Andrassy Budapest'},
  {scope:'city', endpoint:'streets', locationId:'city:Szeged', text:'Kárász utca'},
  {scope:'city', endpoint:'streets', locationId:'city:Győr', text:'Baross Gábor út'},
  {scope:'city', endpoint:'streets', locationId:'city:Pécs', text:'Király utca'}
];

function integer(value, name, minimum, maximum) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`);
  }
  return value;
}

export function validateLoadOptions(input = {}) {
  let url;
  try { url = new URL(input.baseUrl); } catch { throw new Error('A disposable HTTP loopback API origin is required.'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Only an HTTP loopback origin is allowed; cloud, credentials, paths and redirects are forbidden.');
  }
  const users = input.users ?? DEFAULT_USERS;
  if (!Array.isArray(users) || users.length < 1 || users.length > 4
      || new Set(users).size !== users.length) throw new Error('Use one to four distinct user levels.');
  users.forEach(value => integer(value, 'users', 1, 300));
  const stageSeconds = input.stageSeconds ?? 12;
  integer(stageSeconds, 'stageSeconds', 1, 15);
  const timeoutMs = input.timeoutMs ?? 5000;
  integer(timeoutMs, 'timeoutMs', 100, 5000);
  const seed = input.seed ?? 20261128;
  integer(seed, 'seed', 1, 0xffffffff);
  const workloads = input.workloads ?? DEFAULT_WORKLOADS;
  if (!Array.isArray(workloads) || workloads.length < 1 || workloads.length > 2
      || new Set(workloads).size !== workloads.length || workloads.some(value => !DEFAULT_WORKLOADS.includes(value))) {
    throw new Error('Workloads must be hot, mixed, or both.');
  }
  if (stageSeconds * users.length * workloads.length > 120) throw new Error('The planned load must not exceed 120 seconds.');
  return {baseUrl:url.origin, users:[...users], workloads:[...workloads], stageSeconds, timeoutMs, seed};
}

function randomSource(seed) {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
}
const randomInteger = (random, minimum, maximum) => minimum + Math.floor(random() * (maximum - minimum + 1));
const round = value => Math.round(value * 1000) / 1000;
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, Math.max(0, milliseconds)));

/** Stream and retain only a bounded, nationally distributed set of real names. */
export async function loadStreetCorpus(file = new URL('../../dist/data/streets.json.gz', import.meta.url), maximum = 1024) {
  integer(maximum, 'corpus maximum', 16, 2048);
  const source = createReadStream(file);
  const decompressed = source.pipe(createGunzip());
  const lines = createInterface({input:decompressed, crlfDelay:Infinity});
  source.on('error', error => decompressed.destroy(error));
  let header, rows = 0, stride = 1;
  const samples = [];
  try {
    for await (const line of lines) {
      const clean = line.trim().replace(/,$/, '');
      if (!clean || clean === '[' || clean === ']') continue;
      if (!header) {
        header = JSON.parse(clean);
        if (header.schemaVersion !== 1 || !Number.isInteger(header.count) || header.count < 100000
            || !/^[0-9a-f]{64}$/.test(header.datasetVersion ?? '')) throw new Error('Invalid pinned street catalogue header.');
        stride = Math.max(1, Math.ceil(header.count / maximum));
        continue;
      }
      if (rows % stride === 0 && samples.length < maximum) {
        const row = JSON.parse(clean);
        if (typeof row.city !== 'string' || typeof row.name !== 'string' || !row.id?.startsWith('street:')) {
          throw new Error('Invalid pinned street corpus row.');
        }
        // A short real prefix gives many different valid city/name requests.
        // Each sampled street also supplies a global query, in both word orders.
        const name = row.name.trim().slice(0, 32);
        if (name.length >= 2) {
          samples.push({scope:'city', endpoint:'streets', locationId:`city:${row.city}`, text:name});
        }
      }
      rows++;
    }
  } finally {
    lines.close();
    source.destroy();
    decompressed.destroy();
  }
  if (!header || rows !== header.count || samples.length < 100) throw new Error('The pinned street corpus is incomplete.');
  return {
    datasetVersion:header.datasetVersion, streetCount:header.count,
    entries:[...KNOWN_CORPUS, ...samples.flatMap((entry, index) => [entry,
      {scope:'global', endpoint:'locations', text:index % 2 ? `${entry.text} ${entry.locationId.slice(5)}` : `${entry.locationId.slice(5)} ${entry.text}`}])]
  };
}

export function streetRequestPath(entry, query = entry.text) {
  if (!entry || !['streets','locations'].includes(entry.endpoint) || typeof query !== 'string' || query.length < 2 || query.length > 160) {
    throw new Error('Invalid public street request.');
  }
  const params = new URLSearchParams({q:query, limit:String(LIMIT)});
  if (entry.endpoint === 'streets') {
    if (typeof entry.locationId !== 'string' || !/^(city:.{1,100}|district:Budapest:(?:[1-9]|1[0-9]|2[0-3]))$/.test(entry.locationId)
        || /[\u0000-\u001f\u007f]/.test(entry.locationId)) throw new Error('A canonical city or Budapest district is required.');
    params.set('locationId', entry.locationId);
  } else params.set('kind', 'search');
  return `/api/${entry.endpoint}?${params}`;
}

/** The demand timeline is generated before reading any server responses. */
export function buildTypingSchedule({users, stageSeconds, seed, workload, corpus}) {
  const random = randomSource(seed);
  const entries = workload === 'hot' ? KNOWN_CORPUS.slice(0, 4) : corpus;
  if (!Array.isArray(entries) || entries.length < 1) throw new Error('A bounded canonical query corpus is required.');
  const events = [];
  for (let user = 0; user < users; user++) {
    let at = randomInteger(random, 0, 1200);
    while (at < stageSeconds * 1000) {
      const entry = entries[randomInteger(random, 0, entries.length - 1)];
      const text = entry.text.slice(0, 64);
      if (text.length < 2) throw new Error('Corpus query is too short.');
      const pauseAfter = Math.min(text.length - 1, randomInteger(random, 3, 6));
      let pending = null;
      for (let character = 1; character <= text.length; character++) {
        at += randomInteger(random, 80, 140);
        if (pending && at >= pending.at && pending.at < stageSeconds * 1000) events.push(pending);
        pending = character >= 2 ? {at:at + DEBOUNCE_MS, user, endpoint:entry.endpoint, scope:entry.scope,
          path:streetRequestPath(entry, text.slice(0, character))} : null;
        if (character === pauseAfter) at += randomInteger(random, 300, 450);
      }
      if (pending && pending.at < stageSeconds * 1000) events.push(pending);
      at += DEBOUNCE_MS + randomInteger(random, 700, 1400);
    }
  }
  return events.sort((left,right) => left.at - right.at || left.user - right.user);
}

export function latencySummary(values) {
  if (!values.length) return {count:0,p50:null,p95:null,p99:null,max:null};
  const sorted = [...values].sort((left,right) => left - right);
  const percentile = value => round(sorted[Math.max(0, Math.ceil(value * sorted.length) - 1)]);
  return {count:sorted.length,p50:percentile(.50),p95:percentile(.95),p99:percentile(.99),max:round(sorted.at(-1))};
}

function validateItems(value) {
  if (!value || !Array.isArray(value.items) || value.items.length < 1 || value.items.length > LIMIT
      || value.items.some(item => !item || typeof item.id !== 'string' || !item.id || typeof item.label !== 'string' || !item.label)) {
    throw new Error('invalid-items');
  }
  return value.items.length;
}

async function readRequest(baseUrl, path, timeoutMs, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(baseUrl + path, {method:'GET',redirect:'error',signal:controller.signal,
      headers:{Accept:'application/json'},cache:'no-store'});
    const status = response.status;
    if (!response.ok) { await response.body?.cancel?.(); return {status,error:'http-error'}; }
    if (Number(response.headers?.get?.('content-length') || 0) > MAX_RESPONSE_CHARS) {
      await response.body?.cancel?.();
      return {status,error:'invalid-json'};
    }
    const body = await response.text();
    if (body.length > MAX_RESPONSE_CHARS) return {status,error:'invalid-json'};
    let parsed;
    try { parsed = JSON.parse(body); } catch { return {status,error:'invalid-json'}; }
    try { return {status,items:validateItems(parsed)}; } catch { return {status,error:'invalid-items'}; }
  } catch {
    return {status:0,error:controller.signal.aborted?'timeout':'network-error'};
  } finally { clearTimeout(timer); }
}

async function runStage(config, users, workload, corpus, fetchImpl) {
  // Keep each user's trace the same across load levels and later comparisons.
  const traceSeed = (config.seed + (workload === 'mixed' ? 977 : 0)) >>> 0;
  const schedule = buildTypingSchedule({users,stageSeconds:config.stageSeconds,seed:traceSeed,workload,corpus});
  if (schedule.length === 0) throw new Error('The stage has no scheduled demand; increase its duration or user count.');
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const pending = new Map();
  const durations = [], lag = [], endToEnd = [];
  const statusCounts = {}, errorCounts = {}, endpointCounts = {}, scopeCounts = {};
  const queries = new Set();
  let issuedRequests = 0, successfulRequests = 0, failedRequests = 0, busySkipped = 0, lateSkipped = 0, peakInFlight = 0, itemsReturned = 0;
  for (const event of schedule) {
    const elapsed = performance.now() - started;
    if (event.at > elapsed) await sleep(Math.ceil(event.at - elapsed));
    const dispatched = performance.now();
    lag.push(Math.max(0,dispatched - started - event.at));
    if (dispatched - started >= config.stageSeconds * 1000) { lateSkipped++; continue; }
    if (pending.has(event.user)) { busySkipped++; continue; }
    issuedRequests++;
    endpointCounts[event.endpoint] = (endpointCounts[event.endpoint] ?? 0) + 1;
    scopeCounts[event.scope] = (scopeCounts[event.scope] ?? 0) + 1;
    queries.add(event.path);
    const request = readRequest(config.baseUrl, event.path, config.timeoutMs, fetchImpl).then(result => {
      const finished = performance.now();
      durations.push(finished - dispatched);
      endToEnd.push(finished - started - event.at);
      statusCounts[result.status] = (statusCounts[result.status] ?? 0) + 1;
      if (result.error) { failedRequests++; errorCounts[result.error] = (errorCounts[result.error] ?? 0) + 1; }
      else { successfulRequests++; itemsReturned += result.items; }
    }).finally(() => pending.delete(event.user));
    pending.set(event.user,request);
    peakInFlight = Math.max(peakInFlight,pending.size);
  }
  const remaining = config.stageSeconds * 1000 - (performance.now() - started);
  if (remaining > 0) await sleep(remaining);
  const inFlightAtStageEnd = pending.size;
  await Promise.all(pending.values());
  const elapsedMs = performance.now() - started;
  return {users,workload,traceSeed,startedAt,finishedAt:new Date().toISOString(),stageSeconds:config.stageSeconds,elapsedMs:round(elapsedMs),plannedRequests:schedule.length,
    plannedRps:round(schedule.length / config.stageSeconds),issuedRequests,successfulRequests,failedRequests,busySkipped,lateSkipped,
    actualRps:round(issuedRequests / (elapsedMs / 1000)),successfulRps:round(successfulRequests / (elapsedMs / 1000)),
    peakInFlight,inFlightAtStageEnd,uniqueQueries:queries.size,itemsReturned,statusCounts,errorCounts,endpointCounts,scopeCounts,
    responseTimeMs:latencySummary(durations),dispatchLagMs:latencySummary(lag),scheduledToCompletionMs:latencySummary(endToEnd)};
}

export async function runStreetLoad(input = {}) {
  const config = validateLoadOptions(input);
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('Node22 fetch is required.');
  const source = input.corpus ?? await loadStreetCorpus();
  const corpus = Array.isArray(source) ? source : source.entries;
  if (!Array.isArray(corpus) || corpus.length < 1 || corpus.length > 5000) throw new Error('Invalid bounded public street corpus.');
  // Verify both public routes return actual bounded results before any stage.
  const preflight = [];
  for (const entry of [KNOWN_CORPUS[0],KNOWN_CORPUS[3]]) {
    const result = await readRequest(config.baseUrl,streetRequestPath(entry),config.timeoutMs,fetchImpl);
    if (result.error) throw new Error(`Public ${entry.endpoint} preflight failed (${result.error}; HTTP${result.status}).`);
    preflight.push({endpoint:entry.endpoint,status:result.status,items:result.items});
  }
  const stages = [];
  for (const users of config.users) for (const workload of config.workloads) {
    const index = stages.length;
    if (typeof input.onStage === 'function') await input.onStage({phase:'start',index,users,workload});
    const stage = await runStage(config,users,workload,corpus,fetchImpl);
    stages.push(stage);
    if (typeof input.onStage === 'function') await input.onStage({phase:'complete',index,users,workload,summary:stage});
  }
  const sum = name => stages.reduce((total,stage) => total + stage[name],0);
  return {schemaVersion:1,generator:'otthonra-street-http-load-v1',config,preflight,
    corpus:{entries:corpus.length,datasetVersion:source.datasetVersion ?? null,streetCount:source.streetCount ?? null},
    model:{schedule:'response-independent typing demand; at most one in-flight request per typer',debounceMs:DEBOUNCE_MS,
      keyIntervalMs:[80,140],thinkTimeMs:[700,1400],busyDemand:'counted as busySkipped, never silently delayed',
      latencyCaveat:'Response percentiles cover issued requests only; inspect skipped demand and generator dispatch lag as well.',
      locality:'All HTTP requests stay on the disposable runner loopback. This does not measure Cloud SQL network latency or Cloud Run scheduling.'},
    totals:{plannedRequests:sum('plannedRequests'),issuedRequests:sum('issuedRequests'),successfulRequests:sum('successfulRequests'),
      failedRequests:sum('failedRequests'),busySkipped:sum('busySkipped'),lateSkipped:sum('lateSkipped')},stages};
}

export function loadReportMarkdown(report) {
  const display = value => value == null ? '—' : String(value);
  return [
    '### Street autocomplete HTTP load',
    '',
    'Virtual typers follow deterministic typing/pause schedules with 250 ms debounce. They are logical users, not a promise of that many simultaneous HTTP requests.',
    '',
    '| Typers | Workload | Planned requests | Issued | OK | Failed | Busy skipped | Late skipped | Actual RPS | Peak in-flight | p50ms | p95ms | p99ms | Maxms | Dispatch p95ms |',
    '| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.stages.map(stage => `| ${stage.users} | ${stage.workload} | ${stage.plannedRequests} | ${stage.issuedRequests} | ${stage.successfulRequests} | ${stage.failedRequests} | ${stage.busySkipped} | ${stage.lateSkipped} | ${stage.actualRps} | ${stage.peakInFlight} | ${display(stage.responseTimeMs.p50)} | ${display(stage.responseTimeMs.p95)} | ${display(stage.responseTimeMs.p99)} | ${display(stage.responseTimeMs.max)} | ${display(stage.dispatchLagMs.p95)} |`),
    '',
    'Latency percentiles cover issued requests. Busy-skipped demand, late-skipped demand and generator dispatch lag must be included when assessing capacity; fast surviving requests alone do not establish that all users were served. Actual RPS includes the bounded response-drain time.',
    '',
    'The hot workload repeats familiar city/global queries. The mixed workload samples real streets across the pinned national catalogue and uses both city-scoped and global location queries. The load generator adds no response cache.',
    '',
    'Loopback runner measurements compare implementations; they do not reproduce Cloud SQL network latency, mobile networks, Firebase routing or Cloud Run scale-from-zero.',
    ''
  ].join('\n');
}

export function parseLoadArguments(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index], value = args[index+1];
    if (!value || value.startsWith('--')) throw new Error('Every benchmark flag requires one value.');
    const key = {'--base-url':'baseUrl','--output':'output','--users':'users','--stage-seconds':'stageSeconds','--timeout-ms':'timeoutMs','--seed':'seed'}[flag];
    if (!key || Object.hasOwn(parsed,key)) throw new Error('Unknown or duplicate benchmark flag.');
    parsed[key] = key === 'users' ? value.split(',').map(Number) : ['stageSeconds','timeoutMs','seed'].includes(key) ? Number(value) : value;
  }
  if (!parsed.output) throw new Error('Use --output FILE for the benchmark JSON.');
  validateLoadOptions(parsed);
  return parsed;
}

async function main() {
  const options = parseLoadArguments(process.argv.slice(2));
  const report = await runStreetLoad({...options,onStage:event => {
    if (event.phase !== 'complete') return;
    const stage = event.summary;
    console.log(`Street load: users=${stage.users}, workload=${stage.workload}, issued=${stage.issuedRequests}, failed=${stage.failedRequests}, busySkipped=${stage.busySkipped}, p95ms=${stage.responseTimeMs.p95}`);
  }});
  const output = resolve(options.output);
  await mkdir(dirname(output),{recursive:true});
  await writeFile(output,JSON.stringify(report,null,2)+'\n',{mode:0o600});
  await writeFile(output.replace(/\.json$/,'')+'.md',loadReportMarkdown(report),{mode:0o600});
  console.log(`Street load report written; ${report.totals.issuedRequests} issued requests, ${report.totals.failedRequests} failed, ${report.totals.busySkipped} busy demands skipped.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
