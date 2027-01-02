import assert from 'node:assert/strict';
import test from 'node:test';
import {planTestSelection} from '../scripts/ci/change-scope.mjs';
import {CI_JOB_IDS, BROWSER_GROUP_IDS, UI_BROWSER_GROUP_IDS, OCR_BROWSER_GROUP_IDS} from '../scripts/ci/select-tests.mjs';

const BASE = 'a'.repeat(40), HEAD = 'b'.repeat(40), TREE = 'c'.repeat(40), FEATURE = 'd'.repeat(40);
const REPOSITORY_ID = 1441962351;
const repo = {owner: 'st-agnes', repo: 'ingatlan'};
const goodRun = (overrides = {}) => ({id: 900, run_attempt: 2, head_sha: BASE,
  event: 'push', status: 'completed', conclusion: 'success', path: '.github/workflows/ci.yml',
  repository: {id: REPOSITORY_ID}, head_repository: {id: REPOSITORY_ID}, ...overrides});

function harness(event = 'push') {
  const h = {
    context: {repo: {...repo}, sha: HEAD, eventName: event, ref: 'refs/heads/main',
      payload: {repository: {id: REPOSITORY_ID}, before: BASE, after: HEAD}},
    identity: {checkoutSha: HEAD, tree: TREE},
    merge: {sha: HEAD, tree: {sha: TREE}, parents: [{sha: BASE}, {sha: FEATURE}]},
    branch: {name: 'main', commit: {sha: BASE}},
    runs: [goodRun()], latest: null, final: null,
    comparison: {status: 'ahead', base_commit: {sha: BASE}, merge_base_commit: {sha: BASE},
      total_commits: 3, files: [{filename: 'docs/CI-TESTING.md', status: 'modified'}]},
    calls: [], failAt: null, forceFull: false
  };
  if (event === 'pull_request') {
    h.context.ref = 'refs/pull/42/merge';
    h.context.payload.pull_request = {
      base: {sha: BASE, ref: 'main', repo: {id: REPOSITORY_ID}},
      head: {sha: FEATURE, repo: {id: REPOSITORY_ID}}
    };
  }
  if (event === 'workflow_dispatch') h.context.ref = 'refs/heads/codex/selective-tests';
  const call = (method, args) => {
    h.calls.push({method, args});
    if (h.failAt === method) throw new Error('Synthetic inaccessible GitHub history');
  };
  h.github = {rest: {
    git: {async getCommit(args) {call('getCommit', args); return {data: h.merge};}},
    repos: {
      async getBranch(args) {call('getBranch', args); return {data: h.branch};},
      async compareCommitsWithBasehead(args) {call('compare', args); return {data: h.comparison};}
    },
    actions: {
      async listWorkflowRuns(args) {call('listRuns', args); return {data: {workflow_runs: h.runs}};},
      async getWorkflowRun(args) {
        call('getRun', args);
        const count = h.calls.filter(row => row.method === 'getRun').length;
        return {data: count > 1 && h.final ? h.final : h.latest ?? h.runs.find(run => run.id === args.run_id)};
      }
    }
  }};
  h.execute = () => planTestSelection({github: h.github, context: h.context, identity: h.identity, forceFull: h.forceFull});
  return h;
}

function assertFull(result) {
  assert.equal(result.selection.mode, 'full');
  assert.deepEqual(result.selection.jobs, [...CI_JOB_IDS]);
  assert.deepEqual(result.selection.browserGroups, [...BROWSER_GROUP_IDS]);
  assert.equal(result.selection.backendMode, 'integration');
  assert.equal(typeof result.reason, 'string');
  assert.ok(result.reason.length > 0);
}

function assertSelected(result, jobs = ['static-checks'], browserGroups = []) {
  assert.equal(result.selection.mode, 'selected');
  assert.deepEqual(result.selection.jobs, jobs);
  assert.deepEqual(result.selection.browserGroups, browserGroups);
}

test('a normal trusted push compares its entire before-to-checkout range', async () => {
  const h = harness(), result = await h.execute();
  assertSelected(result);
  assert.equal(result.baseSha, BASE);
  assert.equal(result.headSha, HEAD);
  assert.deepEqual(result.scope, {source: 'push-before', pathsCount: 1, baselineRunId: 900});
  assert.deepEqual(h.calls.find(row => row.method === 'compare').args,
    {...repo, basehead: `${BASE}...${HEAD}`, per_page: 100});
  const query = h.calls.find(row => row.method === 'listRuns').args;
  assert.deepEqual(query, {...repo, workflow_id: 'ci.yml', head_sha: BASE, per_page: 30});
  assert.equal('status' in query, false);
  assert.equal('event' in query, false);
  assert.equal(h.calls.filter(row => row.method === 'getRun').length, 2);
});

test('trusted instruction-only changes retain no application test groups', async () => {
  for (const event of ['push', 'pull_request', 'workflow_dispatch']) {
    const h = harness(event);
    h.comparison.files = [{filename: 'AGENTS.md', status: 'modified'}, {filename: '.github/AGENTS.md', status: 'modified'}];
    const result = await h.execute();
    assertSelected(result, []); assert.equal(result.selection.backendMode, 'none');
  }
});

test('trusted email-only ranges select backend units while configuration stays static-only', async () => {
  const h = harness('pull_request');
  h.comparison.files = [
    {filename: 'AGENTS.md', status: 'modified'},
    {filename: 'backend/Otthonra.Api/TransactionalEmail.cs', status: 'modified'},
    {filename: 'backend/Otthonra.Tests/TransactionalEmailTests.cs', status: 'modified'}
  ];
  let result = await h.execute(); assertSelected(result, ['build-and-test']); assert.equal(result.selection.backendMode, 'unit');
  h.comparison.files.push({filename: 'scripts/gcp/prepare-run.mjs', status: 'modified'});
  result = await h.execute(); assertSelected(result, ['static-checks', 'build-and-test']); assert.equal(result.selection.backendMode, 'unit');
  h.comparison.files.push({filename: 'backend/Otthonra.Tests/MatchingTests.cs', status: 'modified'});
  result = await h.execute(); assertSelected(result, ['static-checks', 'build-and-test']); assert.equal(result.selection.backendMode, 'integration');
});

test('trusted photo ranges select both explicit OCR shards while UI-only ranges do not',async()=>{
 for(const event of ['push','pull_request']){
  const h=harness(event);h.comparison.files=[{filename:'tests/property-photo-processing-browser.test.mjs',status:'modified'}];
  assertSelected(await h.execute(),['browser-tests'],[...OCR_BROWSER_GROUP_IDS]);
  h.comparison.files=[{filename:'tests/property-photo-ocr-cases.mjs',status:'modified'}];
  assertSelected(await h.execute(),['static-checks','browser-tests'],[...OCR_BROWSER_GROUP_IDS]);
  h.comparison.files=[{filename:'dist/property-photo-worker.js',status:'modified'}];
  assertSelected(await h.execute(),['static-checks','browser-tests'],['workspace','onboarding',...OCR_BROWSER_GROUP_IDS]);
  h.comparison.files=[{filename:'dist/style.css',status:'modified'}];
  assertSelected(await h.execute(),['static-checks','browser-tests'],[...UI_BROWSER_GROUP_IDS]);
 }
});

test('a multi-commit push includes every changed dependency rather than only the tip commit', async () => {
  const h = harness();
  h.context.ref = 'refs/heads/codex/google-cloud-test';
  h.comparison.total_commits = 7;
  h.comparison.files.push({filename: 'dist/location-map.css', status: 'modified'},
    {filename: 'tests/matching-browser.test.mjs', status: 'modified'});
  const result = await h.execute();
  assertSelected(result, ['static-checks', 'browser-tests'], ['map', 'workspace', 'onboarding']);
  assert.equal(result.scope.pathsCount, 3);
});

test('a PR uses the actual tested synthetic merge first parent and verifies its tree and head parent', async () => {
  const h = harness('pull_request'), result = await h.execute();
  assertSelected(result);
  assert.equal(result.baseSha, BASE);
  assert.equal(result.scope.source, 'pull-request-merge');
  assert.deepEqual(h.calls[0], {method: 'getCommit', args: {...repo, commit_sha: HEAD}});
  assert.equal(h.calls.find(row => row.method === 'compare').args.basehead, `${BASE}...${HEAD}`);
});

test('the synthetic merge first parent is authoritative when the optional payload base SHA is absent', async () => {
  const h = harness('pull_request');
  delete h.context.payload.pull_request.base.sha;
  assertSelected(await h.execute());
});

for (const [label, mutate] of [
  ['fork head repository', h => h.context.payload.pull_request.head.repo.id = 123],
  ['foreign base repository', h => h.context.payload.pull_request.base.repo.id = 123],
  ['missing head repository', h => delete h.context.payload.pull_request.head.repo],
  ['non-merge ref', h => h.context.ref = 'refs/heads/feature'],
  ['wrong synthetic commit', h => h.merge.sha = FEATURE],
  ['wrong tested tree', h => h.merge.tree.sha = BASE],
  ['reversed parents', h => h.merge.parents.reverse()],
  ['missing parent', h => h.merge.parents.pop()],
  ['octopus merge', h => h.merge.parents.push({sha: TREE})],
  ['payload base mismatch', h => h.context.payload.pull_request.base.sha = TREE],
  ['payload head mismatch', h => h.context.payload.pull_request.head.sha = TREE]
]) test(`untrusted PR history runs full validation: ${label}`, async () => {
  const h = harness('pull_request'); mutate(h);
  assertFull(await h.execute());
  assert.equal(h.calls.some(row => row.method === 'compare'), false);
});

test('fork PRs run full without privileged or history API requests', async () => {
  const h = harness('pull_request');
  h.context.payload.pull_request.head.repo.id = 123;
  assertFull(await h.execute());
  assert.deepEqual(h.calls, []);
});

test('renames include previous names and deletions retain the deleted dependency', async () => {
  const rename = harness();
  rename.comparison.files = [{filename: 'docs/old-source.md', previous_filename: 'backend/Otthonra.Api/Program.cs', status: 'renamed'}];
  assertFull(await rename.execute());
  const deletion = harness();
  deletion.comparison.files = [{filename: 'tests/onboarding-browser.test.mjs', status: 'removed'}];
  assertSelected(await deletion.execute(), ['browser-tests'], ['onboarding']);
  const knownRename = harness();
  knownRename.comparison.files = [{filename: 'tests/matching-browser.test.mjs', previous_filename: 'tests/onboarding-browser.test.mjs', status: 'renamed'}];
  const result = await knownRename.execute();
  assertSelected(result, ['browser-tests'], ['workspace', 'onboarding']);
  assert.equal(result.scope.pathsCount, 2);
});

for (const [label, mutate] of [
  ['zero before commit', h => h.context.payload.before = '0'.repeat(40)],
  ['missing before commit', h => delete h.context.payload.before],
  ['abbreviated before commit', h => h.context.payload.before = 'abc1234'],
  ['untrusted push branch', h => h.context.ref = 'refs/heads/feature'],
  ['deleted branch', h => h.context.payload.deleted = true],
  ['forced update', h => h.context.payload.forced = true],
  ['after differs from checkout', h => h.context.payload.after = FEATURE],
  ['diverged comparison', h => h.comparison.status = 'diverged'],
  ['behind comparison', h => h.comparison.status = 'behind'],
  ['comparison resolved a different base', h => h.comparison.base_commit.sha = FEATURE],
  ['comparison merge base predates before', h => h.comparison.merge_base_commit.sha = FEATURE]
]) test(`missing or rewritten push history requires full validation: ${label}`, async () => {
  const h = harness(); mutate(h); assertFull(await h.execute());
});

test('manual feature runs compare all unmerged changes against current healthy main', async () => {
  const h = harness('workflow_dispatch');
  h.context.payload.before = FEATURE;
  const result = await h.execute();
  assertSelected(result);
  assert.equal(result.baseSha, BASE);
  assert.equal(result.scope.source, 'manual-main-baseline');
  assert.deepEqual(h.calls[0], {method: 'getBranch', args: {...repo, branch: 'main'}});
  assert.equal(h.calls.find(row => row.method === 'compare').args.basehead, `${BASE}...${HEAD}`);
});

test('manual full_suite flags and manual main always run full without scope API calls', async () => {
  for (const value of [true, 'true', 'invalid', null]) {
    const h = harness('workflow_dispatch');
    h.context.payload.inputs = {full_suite: value};
    assertFull(await h.execute());
    assert.deepEqual(h.calls, []);
  }
  const main = harness('workflow_dispatch');
  main.context.ref = 'refs/heads/main';
  assertFull(await main.execute());
  assert.deepEqual(main.calls, []);
  for (const value of [false, 'false']) {
    const h = harness('workflow_dispatch');
    h.context.payload.inputs = {full_suite: value};
    assertSelected(await h.execute());
  }
});

test('explicit full validation bypasses all changed-scope history and baseline lookups', async () => {
  const h = harness(); h.forceFull = true;
  assertFull(await h.execute());
  assert.deepEqual(h.calls, []);
});

test('a missing or unhealthy latest exact-SHA baseline cannot hide behind an older green run', async () => {
  for (const run of [null, goodRun({status: 'queued', conclusion: null}),
    goodRun({status: 'in_progress', conclusion: null}), goodRun({conclusion: 'failure'}),
    goodRun({conclusion: 'cancelled'}), goodRun({conclusion: 'skipped'}),
    goodRun({run_attempt: undefined}), goodRun({id: undefined})]) {
    const h = harness();
    h.runs = run ? [goodRun({id: 800, run_attempt: 1}), run] : [];
    assertFull(await h.execute());
    assert.equal(h.calls.some(row => row.method === 'compare'), false);
  }
  const newerGreen = harness();
  newerGreen.runs = [goodRun({id: 800, conclusion: 'failure'}), goodRun()];
  assertSelected(await newerGreen.execute());
});

for (const [label, overrides] of [
  ['other SHA', {head_sha: FEATURE}], ['other repository', {repository: {id: 123}}],
  ['fork head repository', {head_repository: {id: 123}}], ['missing head repository', {head_repository: null}],
  ['noncanonical workflow', {path: '.github/workflows/deploy-dev.yml'}],
  ['PR result', {event: 'pull_request'}], ['privileged PR result', {event: 'pull_request_target'}],
  ['missing latest attempt', {run_attempt: undefined}]
]) test(`untrusted baseline CI does not authorize selection: ${label}`, async () => {
  const h = harness(); h.runs = [goodRun(overrides)];
  assertFull(await h.execute());
  assert.equal(h.calls.some(row => row.method === 'compare'), false);
});

test('unrelated CI runs cannot mask a trusted exact-SHA successful baseline', async () => {
  const h = harness();
  h.runs = [goodRun({id: 999, event: 'pull_request', status: 'queued', conclusion: null}), goodRun()];
  assertSelected(await h.execute());
  h.runs = [goodRun({event: 'workflow_dispatch'})];
  assertSelected(await h.execute());
});

test('latest baseline attempts are rechecked before and after changed paths are resolved', async () => {
  for (const phase of ['latest', 'final']) {
    for (const change of [{run_attempt: 3, status: 'in_progress', conclusion: null},
      {run_attempt: 3, conclusion: 'failure'}, {run_attempt: 3}, {id: 901},
      {head_sha: FEATURE}, {head_repository: {id: 123}}]) {
      const h = harness(); h[phase] = goodRun(change);
      assertFull(await h.execute());
    }
  }
});

test('large, truncated, malformed, and unsafe changed-file responses fail closed', async () => {
  const mutations = [
    h => h.comparison.files = Array.from({length: 300}, (_, index) => ({filename: `docs/${index}.md`, status: 'modified'})),
    h => h.comparison.files = null,
    h => delete h.comparison.files,
    h => h.comparison.truncated = true,
    h => h.comparison.files_truncated = true,
    h => h.comparison.total_files = 2,
    h => h.comparison.files[0].status = 'unknown',
    h => h.comparison.files[0] = {filename: 'docs/moved.md', status: 'renamed'},
    ...['', '/etc/passwd', '../README.md', 'docs/../README.md', 'docs//test.md', 'docs/./test.md',
      'docs\\test.md', 'docs/test\n.md', 'a'.repeat(4097)].map(filename => h => h.comparison.files[0].filename = filename),
    h => h.comparison.files[0].previous_filename = '../backend/Program.cs'
  ];
  for (const mutate of mutations) {
    const h = harness(); mutate(h); assertFull(await h.execute());
  }
  const complete = harness();
  complete.comparison.files = Array.from({length: 299}, (_, index) => ({filename: `docs/${index}.md`, status: 'modified'}));
  assertSelected(await complete.execute());
});

test('all API errors and missing history fall back to full validation', async () => {
  for (const [event, method] of [['pull_request', 'getCommit'], ['workflow_dispatch', 'getBranch'],
    ['push', 'listRuns'], ['push', 'getRun'], ['push', 'compare']]) {
    const h = harness(event); h.failAt = method; assertFull(await h.execute());
  }
  for (const mutate of [h => h.branch.commit = null, h => h.branch.commit.sha = 'main']) {
    const h = harness('workflow_dispatch'); mutate(h); assertFull(await h.execute());
  }
  const missingRuns = harness(); missingRuns.runs = undefined;
  assertFull(await missingRuns.execute());
});

test('unsupported events, foreign contexts, and mismatched actual checkouts always run full', async () => {
  for (const mutate of [h => h.context.eventName = 'pull_request_target',
    h => h.context.repo.owner = 'fork', h => h.context.payload.repository.id = 123,
    h => h.identity.checkoutSha = FEATURE, h => h.identity.tree = null,
    h => h.context.sha = null, h => h.forceFull = 'true']) {
    const h = harness(); mutate(h); assertFull(await h.execute());
    assert.deepEqual(h.calls, []);
  }
  assertFull(await planTestSelection());
});
