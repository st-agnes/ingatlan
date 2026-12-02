import {selectTests} from './select-tests.mjs';

// Repository and workflow identity are policy, never values supplied by a PR.
const REPOSITORY_ID = '1441962351';
const REPOSITORY = 'st-agnes/ingatlan';
const WORKFLOW_PATH = '.github/workflows/ci.yml';
const HASH = /^[a-f0-9]{40}$/;
const TRUSTED_PUSH_REFS = new Set(['refs/heads/main', 'refs/heads/codex/google-cloud-test']);
const BASELINE_EVENTS = new Set(['push', 'workflow_dispatch']);
const FILE_STATUSES = new Set(['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged']);
const MAX_COMPARE_FILES = 300;
const validSha = value => typeof value === 'string' && HASH.test(value) && value !== '0'.repeat(40);
const positiveInteger = value => Number.isSafeInteger(value) && value > 0;

function trustedContext(context) {
  return String(context?.payload?.repository?.id) === REPOSITORY_ID
    && `${context?.repo?.owner}/${context?.repo?.repo}` === REPOSITORY;
}

function canonicalRun(run, baseSha) {
  return run?.head_sha === baseSha && BASELINE_EVENTS.has(run.event)
    && run.path === WORKFLOW_PATH
    && String(run.repository?.id) === REPOSITORY_ID
    && String(run.head_repository?.id) === REPOSITORY_ID;
}

function trustedRun(run, baseSha) {
  return canonicalRun(run, baseSha) && positiveInteger(run.id) && positiveInteger(run.run_attempt);
}

function successfulRun(run) {
  return run.status === 'completed' && run.conclusion === 'success';
}

function safePath(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096
    && !/[\x00-\x1f\x7f\\]/.test(value) && !value.startsWith('/')
    && !value.split('/').some(part => part === '' || part === '.' || part === '..');
}

function changedPaths(comparison, baseSha) {
  if (!comparison || !['ahead', 'identical'].includes(comparison.status)
    || comparison.base_commit?.sha !== baseSha || comparison.merge_base_commit?.sha !== baseSha) {
    throw new Error('The comparison does not prove a complete descendant of the trusted baseline.');
  }
  const files = comparison.files;
  // GitHub returns at most 300 files on the first compare page. Exactly 300
  // cannot distinguish a complete response from a truncated response.
  if (!Array.isArray(files) || files.length >= MAX_COMPARE_FILES || comparison.truncated === true
    || comparison.files_truncated === true
    || comparison.total_files !== undefined && comparison.total_files !== files.length) {
    throw new Error('The changed-file comparison is missing or may be truncated.');
  }
  const paths = new Set();
  for (const file of files) {
    if (!FILE_STATUSES.has(file?.status) || !safePath(file.filename)
      || file.status === 'renamed' && !safePath(file.previous_filename)
      || file.previous_filename !== undefined && !safePath(file.previous_filename)) {
      throw new Error('The comparison contains an invalid or incomplete changed path.');
    }
    paths.add(file.filename);
    if (file.previous_filename !== undefined) paths.add(file.previous_filename);
  }
  return [...paths].sort();
}

/**
 * Derive a complete comparison from trusted GitHub history. No shell fetch or
 * PR-provided path list participates in the decision. Every uncertainty is a
 * full-validation result, including API failures and an unhealthy baseline.
 */
export async function planTestSelection({github, context, identity, forceFull = false} = {}) {
  let baseSha = null, source = 'unknown', baselineRun = null, pathsCount = 0;
  const headSha = validSha(identity?.checkoutSha) ? identity.checkoutSha : null;
  const result = selection => ({selection, baseSha, headSha, reason: selection.reason,
    scope: {source, pathsCount, baselineRunId: baselineRun?.id ?? null}});
  const full = reason => result(selectTests({paths: [], forceFull: true, reason}));
  if (typeof forceFull !== 'boolean') return full('The full-suite input is invalid.');
  if (forceFull) return full('Full validation was explicitly requested.');
  const manualFull = context?.payload?.inputs?.full_suite;
  if (context?.eventName === 'workflow_dispatch' && (manualFull === true || manualFull === 'true')) {
    return full('The manual full-suite input requires full validation.');
  }
  if (context?.eventName === 'workflow_dispatch' && manualFull !== undefined
    && manualFull !== false && manualFull !== 'false') return full('The manual full-suite input is invalid.');
  if (!trustedContext(context) || !headSha || !validSha(identity?.tree) || context.sha !== headSha) {
    return full('The trusted repository or actual checkout identity could not be verified.');
  }

  try {
    const repo = context.repo;
    if (context.eventName === 'pull_request') {
      source = 'pull-request-merge';
      const pull = context.payload.pull_request;
      if (!pull || String(pull.base?.repo?.id) !== REPOSITORY_ID
        || String(pull.head?.repo?.id) !== REPOSITORY_ID) {
        return full('Fork or missing pull-request repository identity requires full validation.');
      }
      if (!/^refs\/pull\/[1-9]\d*\/merge$/.test(context.ref ?? '') || !validSha(pull.head.sha)) {
        return full('The pull request is not an identifiable synthetic merge checkout.');
      }
      const {data: merge} = await github.rest.git.getCommit({...repo, commit_sha: headSha});
      if (merge?.sha !== headSha || merge.tree?.sha !== identity.tree || merge.parents?.length !== 2
        || !validSha(merge.parents[0]?.sha) || merge.parents[1]?.sha !== pull.head.sha
        || pull.base.sha !== undefined && pull.base.sha !== merge.parents[0].sha) {
        return full('The tested pull-request merge parents or tree could not be verified.');
      }
      baseSha = merge.parents[0].sha;
    } else if (context.eventName === 'push') {
      source = 'push-before';
      if (!TRUSTED_PUSH_REFS.has(context.ref) || !validSha(context.payload.before)
        || context.payload.deleted === true || context.payload.forced === true
        || context.payload.after !== undefined && context.payload.after !== headSha) {
        return full('The push has no trustworthy previous commit on a supported branch.');
      }
      baseSha = context.payload.before;
    } else if (context.eventName === 'workflow_dispatch') {
      source = 'manual-main-baseline';
      if (context.ref === 'refs/heads/main') return full('A manual main run has no trustworthy before commit.');
      if (typeof context.ref !== 'string' || !context.ref.startsWith('refs/heads/')
        || !safePath(context.ref.slice('refs/heads/'.length))) {
        return full('The manually selected branch could not be verified.');
      }
      const {data: main} = await github.rest.repos.getBranch({...repo, branch: 'main'});
      if (!validSha(main?.commit?.sha)) return full('The current main baseline could not be resolved.');
      baseSha = main.commit.sha;
    } else {
      return full('This event has no trusted changed-path baseline.');
    }

    // Do not filter status/event in the API: that can hide a newer pending or
    // failed run and make an older success appear to be the latest execution.
    const {data: runs} = await github.rest.actions.listWorkflowRuns({...repo,
      workflow_id: 'ci.yml', head_sha: baseSha, per_page: 30});
    if (!Array.isArray(runs?.workflow_runs) || runs.workflow_runs.length > 30) {
      return full('The baseline CI history is missing or invalid.');
    }
    const candidates = runs.workflow_runs.filter(run => canonicalRun(run, baseSha));
    if (candidates.some(run => !trustedRun(run, baseSha))) {
      return full('The baseline CI history has missing run or attempt identity.');
    }
    candidates.sort((a, b) => b.id - a.id);
    baselineRun = candidates[0] ?? null;
    if (!baselineRun || !successfulRun(baselineRun)) {
      return full('The latest trusted baseline CI run is missing, pending, or unsuccessful.');
    }
    const {data: latest} = await github.rest.actions.getWorkflowRun({...repo, run_id: baselineRun.id});
    if (!trustedRun(latest, baseSha) || latest.id !== baselineRun.id
      || latest.run_attempt !== baselineRun.run_attempt || !successfulRun(latest)) {
      return full('The latest baseline CI attempt could not be verified as successful.');
    }
    baselineRun = latest;
    const {data: comparison} = await github.rest.repos.compareCommitsWithBasehead({...repo,
      basehead: `${baseSha}...${headSha}`, per_page: 100});
    const paths = changedPaths(comparison, baseSha);
    pathsCount = paths.length;
    // A rerun beginning while paths are resolved invalidates the snapshot.
    const {data: finalRun} = await github.rest.actions.getWorkflowRun({...repo, run_id: baselineRun.id});
    if (!trustedRun(finalRun, baseSha) || finalRun.id !== baselineRun.id
      || finalRun.run_attempt !== baselineRun.run_attempt || !successfulRun(finalRun)) {
      return full('The baseline CI attempt changed during changed-path verification.');
    }
    return result(selectTests({paths, complete: true, truncated: false}));
  } catch {
    return full('Trusted history, baseline CI, or the complete changed-path comparison could not be verified.');
  }
}
