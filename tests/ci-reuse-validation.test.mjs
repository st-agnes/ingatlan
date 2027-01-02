import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {OCR_BROWSER_GROUP_IDS} from '../scripts/ci/select-tests.mjs';
import {CI_POLICY,MAX_PROOF_AGE_MS,REPOSITORY_ID,REPOSITORY,WORKFLOW_PATH,REQUIRED_JOBS,REQUIRED_JOB_NAMES,
  FULL_SELECTION,normalizeSelection,selectionFromPlan,receiptArtifactName,readCheckoutIdentity,validateJobResults,validateReusedJobResults,makeValidationReceipt,
  validateReusedPlan,findReusableValidation} from '../scripts/ci/reuse-validation.mjs';

const identity=Object.freeze({tree:'a'.repeat(40),checkoutSha:'b'.repeat(40),workflowBlobSha:'c'.repeat(40),reuseBlobSha:'d'.repeat(40),
  selectorBlobSha:'2'.repeat(40),scopeBlobSha:'3'.repeat(40)});
const sourceCheckout='f'.repeat(40),sourceHead='e'.repeat(40);
const now=Date.parse('2026-11-21T12:00:00Z');
const context=()=>({repo:{owner:'st-agnes',repo:'ingatlan'},payload:{repository:{id:1441962351}},
  sha:identity.checkoutSha,eventName:'push',ref:'refs/heads/main',runId:1000});
const planOutputs=(value=identity,selection=FULL_SELECTION)=>({reuse:'false',tree:value.tree,checkout_sha:value.checkoutSha,
  workflow_blob_sha:value.workflowBlobSha,selection:JSON.stringify(selection),backend_mode:selection.backendMode});
const fullNeeds=(value=identity)=>({plan:{result:'success',outputs:planOutputs(value)},
  ...Object.fromEntries(REQUIRED_JOBS.map(name=>[name,{result:'success'}]))});
const reusedPlan=()=>({result:'success',outputs:{...planOutputs(),reuse:'true',source_run_id:'900',source_attempt:'2'}});
const selected=Object.freeze({mode:'selected',jobs:['static-checks','browser-tests'],browserGroups:['map'],backendMode:'none'});
const selectedNeeds=(value=identity,selection=selected)=>({plan:{result:'success',outputs:planOutputs(value,selection)},
  ...Object.fromEntries(REQUIRED_JOBS.map(name=>[name,{result:name==='guided-forms-and-discovery'||selection.jobs.includes(name)?'success':'skipped'}]))});

function zip(entries,{zip64=false,compression=8}={}) {
  const script=`import base64,io,json,sys,zipfile\nitems=json.loads(base64.b64decode(sys.argv[1]))\nout=io.BytesIO()\nwith zipfile.ZipFile(out,'w',${compression}) as archive:\n for item in items:\n  if ${zip64?'True':'False'}:\n   with archive.open(item['name'],'w',force_zip64=True) as handle: handle.write(item['value'].encode())\n  else: archive.writestr(item['name'],item['value'])\nsys.stdout.buffer.write(out.getvalue())\n`;
  return execFileSync('python3',['-c',script,Buffer.from(JSON.stringify(entries)).toString('base64')],{stdio:['ignore','pipe','pipe'],maxBuffer:128*1024,timeout:5000});
}

function harness() {
  const current=context(),sourceIdentity={...identity,checkoutSha:sourceCheckout};
  const sourceContext={...context(),sha:sourceCheckout,eventName:'pull_request',ref:'refs/pull/1/merge',runId:900};
  const receipt=makeValidationReceipt({context:sourceContext,...sourceIdentity,runAttempt:2,needs:fullNeeds(sourceIdentity)});
  const run={id:900,run_attempt:2,head_sha:sourceHead,event:'pull_request',status:'completed',conclusion:'success',
    path:WORKFLOW_PATH,repository:{id:1441962351},head_repository:{id:1441962351},updated_at:'2026-11-21T11:55:00Z'};
  const artifact={id:901,name:receiptArtifactName(identity.tree),expired:false,size_in_bytes:1000,
    workflow_run:{id:900,repository_id:1441962351,head_repository_id:1441962351,head_sha:sourceHead}};
  const jobs=[...REQUIRED_JOB_NAMES,'Plan CI validation','CI validation'].map((name,index)=>({id:index+1,name,status:'completed',conclusion:'success'}));
  const commit={sha:sourceCheckout,tree:{sha:identity.tree},parents:[{sha:'1'.repeat(40)},{sha:sourceHead}]};
  const h={current,receipt,run,artifact,jobs,commit,artifacts:[artifact],calls:[],latestRun:null,archive:null,
    workflowSha:identity.workflowBlobSha,reuseSha:identity.reuseBlobSha,selectorSha:identity.selectorBlobSha,scopeSha:identity.scopeBlobSha,
    selection:FULL_SELECTION,failAt:null,downloads:0};
  const call=(method,args)=>{h.calls.push({method,args});if(h.failAt===method)throw new Error('Synthetic unavailable proof');};
  const github={rest:{actions:{
    async listArtifactsForRepo(args){call('listArtifactsForRepo',args);return {data:{artifacts:h.artifacts}};},
    async getWorkflowRun(args){call('getWorkflowRun',args);const count=h.calls.filter(row=>row.method==='getWorkflowRun').length;return {data:count>1&&h.latestRun?h.latestRun:h.run};},
    async downloadArtifact(args){call('downloadArtifact',args);h.downloads++;return {data:h.archive??zip([{name:'receipt.json',value:JSON.stringify(h.receipt)}])};},
    async listJobsForWorkflowRun(args){call('listJobsForWorkflowRun',args);return {data:{jobs:h.jobs}};}
  },git:{async getCommit(args){call('getCommit',args);return {data:h.commit};}},
  repos:{async getContent(args){call('getContent',args);return {data:{type:'file',sha:args.path===WORKFLOW_PATH?h.workflowSha
    :args.path.endsWith('reuse-validation.mjs')?h.reuseSha:args.path.endsWith('select-tests.mjs')?h.selectorSha:h.scopeSha}};}}}};
  h.execute=()=>findReusableValidation({github,context:h.current,...identity,selection:h.selection,now});return h;
}

function selectiveHarness(selection=selected) {
  const h=harness();h.selection=selection;
  h.receipt=makeValidationReceipt({context:{...context(),sha:sourceCheckout,eventName:'pull_request',runId:900},
    ...identity,checkoutSha:sourceCheckout,runAttempt:2,needs:selectedNeeds({...identity,checkoutSha:sourceCheckout},selection)});
  const names=['Guided forms and discovery controls','Plan CI validation','CI validation'];
  if(selection.jobs.includes('static-checks'))names.push('Static checks');
  for(const group of selection.browserGroups)names.push(`Browser regression (${group})`);
  if(selection.jobs.includes('build-and-test'))names.push(selection.backendMode==='unit'?'Backend unit tests (no MySQL)':'Build and test (MySQL 8.4)');
  h.jobs=names.map((name,index)=>({id:index+1,name,status:'completed',conclusion:'success'}));
  return h;
}

test('the receipt proves every full group and uses a content-addressed artifact name',()=>{
 const h=harness();
 assert.equal(h.receipt.policy,CI_POLICY);assert.equal(h.receipt.repositoryId,REPOSITORY_ID);assert.equal(h.receipt.repository,REPOSITORY);
 assert.equal(h.receipt.mode,'full');assert.deepEqual(h.receipt.requiredJobs,REQUIRED_JOBS);
 assert.deepEqual(h.receipt.browserGroups,FULL_SELECTION.browserGroups);
 assert.equal(receiptArtifactName(identity.tree),`ci-tree-${identity.tree}-v3`);
 for(const invalid of ['',null,'x'.repeat(40),'a'.repeat(39)])assert.throws(()=>receiptArtifactName(invalid));
});

test('a successful full PR merge checkout authorizes identical main bytes despite different commit SHAs',async()=>{
 const h=harness(),result=await h.execute();
 assert.equal(result.reuse,true);assert.equal(result.sourceRunId,900);assert.equal(result.sourceAttempt,2);assert.equal(result.tree,identity.tree);
 assert.deepEqual(h.calls[0],{method:'listArtifactsForRepo',args:{owner:'st-agnes',repo:'ingatlan',name:receiptArtifactName(identity.tree),per_page:100}});
 assert.ok(h.calls.some(row=>row.method==='getCommit'&&row.args.commit_sha===sourceCheckout));
 assert.ok(h.calls.some(row=>row.method==='listJobsForWorkflowRun'&&row.args.filter==='latest'));
 for(const path of [WORKFLOW_PATH,'scripts/ci/reuse-validation.mjs','scripts/ci/select-tests.mjs','scripts/ci/change-scope.mjs'])
  assert.ok(h.calls.some(row=>row.method==='getContent'&&row.args.path===path&&row.args.ref===sourceHead));
});

test('selected receipts prove only their actual jobs and browser groups',async()=>{
 const h=selectiveHarness();
 assert.equal(h.receipt.mode,'selected');assert.equal(h.receipt.schemaVersion,3);
 assert.deepEqual(h.receipt.requiredJobs,['static-checks','browser-tests','guided-forms-and-discovery']);
 assert.deepEqual(h.receipt.browserGroups,['map']);
 assert.deepEqual(Object.keys(h.receipt.jobResults),h.receipt.requiredJobs);
 assert.equal((await h.execute()).reuse,true);
 const full=harness();full.selection=selected;assert.equal((await full.execute()).reuse,true,'Complete coverage can satisfy a selected target.');
 h.selection=FULL_SELECTION;assert.equal((await h.execute()).reuse,false,'Selected coverage can never replace a full target.');
});

test('OCR reuse requires both named shards to succeed exactly once',async()=>{
 const selection={mode:'selected',jobs:['browser-tests'],browserGroups:[...OCR_BROWSER_GROUP_IDS],backendMode:'none'};
 assert.equal((await selectiveHarness(selection).execute()).reuse,true);
 for(const group of OCR_BROWSER_GROUP_IDS){
  const name=`Browser regression (${group})`;
  for(const conclusion of ['failure','cancelled','skipped']){
   const h=selectiveHarness(selection);h.jobs.find(job=>job.name===name).conclusion=conclusion;
   assert.equal((await h.execute()).reuse,false,`${name} ${conclusion}`);
  }
  const missing=selectiveHarness(selection);missing.jobs=missing.jobs.filter(job=>job.name!==name);
  assert.equal((await missing.execute()).reuse,false,`${name} missing`);
  const duplicate=selectiveHarness(selection);duplicate.jobs.push({...duplicate.jobs.find(job=>job.name===name)});
  assert.equal((await duplicate.execute()).reuse,false,`${name} duplicated`);
 }
 const incomplete=selectiveHarness({...selection,browserGroups:[OCR_BROWSER_GROUP_IDS[0]]});
 incomplete.selection=selection;assert.equal((await incomplete.execute()).reuse,false,'One shard cannot prove the complete photo test');
});

test('selected reuse requires exact canonical coverage independently of explanatory reasons',async()=>{
 const h=selectiveHarness();h.selection={...selected,reason:'The current delta has the same required checks.'};
 assert.equal((await h.execute()).reuse,true);
 for(const selection of [
  {mode:'selected',jobs:['static-checks'],browserGroups:[],backendMode:'none'},
  {mode:'selected',jobs:['static-checks','browser-tests'],browserGroups:['locations'],backendMode:'none'},
  {mode:'selected',jobs:['static-checks','browser-tests'],browserGroups:['map','locations'],backendMode:'none'}
 ]){h.selection=selection;assert.equal((await h.execute()).reuse,false);}
 h.selection=selected;h.receipt.mode='full';assert.equal((await h.execute()).reuse,false,'A partial receipt cannot relabel itself full.');
});

test('selected proof requires each covered job and every always-run gate to succeed exactly once',async()=>{
 for(const name of ['Static checks','Browser regression (map)','Guided forms and discovery controls','Plan CI validation','CI validation']){
  const h=selectiveHarness();h.jobs.find(job=>job.name===name).conclusion='skipped';assert.equal((await h.execute()).reuse,false,name);
  const absent=selectiveHarness();absent.jobs=absent.jobs.filter(job=>job.name!==name);assert.equal((await absent.execute()).reuse,false,name);
  const duplicate=selectiveHarness();duplicate.jobs.push({...duplicate.jobs.find(job=>job.name===name)});assert.equal((await duplicate.execute()).reuse,false,name);
 }
 const skipped=selectiveHarness();skipped.jobs.push({name:'Container packaging',status:'completed',conclusion:'skipped'});
 assert.equal((await skipped.execute()).reuse,true,'An intentionally skipped unrelated job is allowed.');
 for(const conclusion of ['failure','cancelled']){
  const h=selectiveHarness();h.jobs.push({name:'Container packaging',status:'completed',conclusion});assert.equal((await h.execute()).reuse,false);
 }
});

test('selected receipt creation distinguishes intentional omissions from missing required coverage',()=>{
 assert.equal(validateJobResults(selectedNeeds(),selected),true);
 for(const name of ['static-checks','browser-tests','guided-forms-and-discovery'])for(const result of [undefined,'skipped','failure','cancelled']){
  const needs=selectedNeeds();needs[name]={result};
  assert.throws(()=>makeValidationReceipt({context:context(),...identity,runAttempt:1,needs}));
 }
 for(const result of ['failure','cancelled','success']){
  const needs=selectedNeeds();needs['container-package']={result};assert.throws(()=>validateJobResults(needs,selected));
 }
 const absent=selectedNeeds();delete absent['container-package'];assert.equal(validateJobResults(absent,selected),true);
 const reused=selectedNeeds();reused.plan.outputs.reuse='true';
 assert.throws(()=>makeValidationReceipt({context:context(),...identity,runAttempt:1,needs:reused}),'Reuse never creates a new selected receipt.');
});

test('coverage rejects malformed, duplicate, reordered, unknown and incompatible selections',()=>{
 assert.deepEqual(normalizeSelection({...selected,reason:'Render-only change'}),selected);
 assert.deepEqual(selectionFromPlan({outputs:{selection:JSON.stringify(selected),backend_mode:'none'}}),selected);
 for(const value of [null,{},[],{...selected,mode:'reused'},{...selected,jobs:['browser-tests','static-checks']},
  {...selected,jobs:['static-checks','static-checks','browser-tests']},{...selected,jobs:['static-checks','unknown']},
  {...selected,browserGroups:['unknown']},{...selected,browserGroups:[]},{...selected,jobs:['static-checks']},
  {...selected,mode:'full'},{...selected,extra:true},{mode:'selected',jobs:[],browserGroups:[]},
  {...selected,backendMode:undefined},{...selected,backendMode:'unknown'},{...selected,backendMode:'unit'},
  {...selected,jobs:['build-and-test'],browserGroups:[],backendMode:'none'},
  {...FULL_SELECTION,backendMode:'unit'}])assert.throws(()=>normalizeSelection(value));
 for(const selection of [undefined,'not json','{}'])assert.throws(()=>selectionFromPlan({outputs:{selection}}));
});

test('backend execution output must match the canonical coverage before creating or reusing proof',()=>{
 for(const selection of [selected,{mode:'selected',jobs:['build-and-test'],browserGroups:[],backendMode:'unit'},FULL_SELECTION]){
  assert.deepEqual(selectionFromPlan({outputs:planOutputs(identity,selection)}),normalizeSelection(selection));
  for(const backend_mode of [undefined,'',false,'unknown',...['none','unit','integration'].filter(mode=>mode!==selection.backendMode)]){
   const needs=selectedNeeds(identity,selection);needs.plan.outputs.backend_mode=backend_mode;
   assert.throws(()=>selectionFromPlan(needs.plan),/backend execution mode/);
   assert.throws(()=>makeValidationReceipt({context:context(),...identity,runAttempt:1,needs}),/backend execution mode/);
   const plan=reusedPlan();plan.outputs={...plan.outputs,selection:JSON.stringify(selection),backend_mode};
   assert.throws(()=>validateReusedPlan({context:context(),identity,plan}),/backend execution mode/);
  }
 }
});

test('a selection without browser work still requires the guided gate and can create only selected coverage',()=>{
 const selection={mode:'selected',jobs:['static-checks'],browserGroups:[],backendMode:'none'};
 const receipt=makeValidationReceipt({context:context(),...identity,runAttempt:1,needs:selectedNeeds(identity,selection)});
 assert.deepEqual(receipt.requiredJobs,['static-checks','guided-forms-and-discovery']);
 assert.deepEqual(receipt.browserGroups,[]);assert.equal(receipt.mode,'selected');
 const needs=selectedNeeds(identity,selection);needs['guided-forms-and-discovery'].result='skipped';
 assert.throws(()=>makeValidationReceipt({context:context(),...identity,runAttempt:1,needs}));
});

test('backend unit receipts cannot authorize MySQL integration while full receipts cover both modes',async()=>{
 const unit={mode:'selected',jobs:['build-and-test'],browserGroups:[],backendMode:'unit'};
 const integration={...unit,backendMode:'integration'};
 const h=selectiveHarness(unit);
 assert.equal(h.receipt.backendMode,'unit');assert.deepEqual(h.receipt.requiredJobs,['guided-forms-and-discovery','build-and-test']);
 assert.equal((await h.execute()).reuse,true);
 h.selection=integration;assert.equal((await h.execute()).reuse,false,'The same job ID does not imply database coverage.');
 h.selection=FULL_SELECTION;assert.equal((await h.execute()).reuse,false,'Unit proof cannot replace full validation.');
 h.selection=integration;h.receipt.backendMode='integration';
 assert.equal((await h.execute()).reuse,false,'Relabelling the receipt fails against the actual unit-only job name.');
 const complete=harness();complete.selection=unit;assert.equal((await complete.execute()).reuse,true,'Full source proof still requires its MySQL job, not the requested unit job name.');
 complete.selection=integration;assert.equal((await complete.execute()).reuse,true);
 const exact=selectiveHarness(integration);assert.equal((await exact.execute()).reuse,true);
 exact.selection=unit;assert.equal((await exact.execute()).reuse,false,'Selected coverage remains exact, including backend mode.');
});

test('backend proof checks its actual unit job and rejects unexpected integration executions',async()=>{
 const selection={mode:'selected',jobs:['build-and-test'],browserGroups:[],backendMode:'unit'};
 const make=()=>selectiveHarness(selection);
 for(const mutate of [
  h=>h.jobs=h.jobs.filter(job=>job.name!=='Backend unit tests (no MySQL)'),
  h=>h.jobs.find(job=>job.name==='Backend unit tests (no MySQL)').conclusion='skipped',
  h=>h.jobs.find(job=>job.name==='Backend unit tests (no MySQL)').name='Build and test (MySQL 8.4)',
  h=>h.jobs.push({...h.jobs.find(job=>job.name==='Backend unit tests (no MySQL)')}),
  h=>h.jobs.push({name:'Build and test (MySQL 8.4)',status:'completed',conclusion:'success'}),
  h=>h.jobs.push({name:'Build and test (MySQL 8.4)',status:'completed',conclusion:'failure'})
 ]){const h=make();mutate(h);assert.equal((await h.execute()).reuse,false);}
 const skipped=make();skipped.jobs.push({name:'Build and test (MySQL 8.4)',status:'completed',conclusion:'skipped'});
 assert.equal((await skipped.execute()).reuse,true);
 const full=harness();full.jobs.push({name:'Backend unit tests (no MySQL)',status:'completed',conclusion:'success'});
 assert.equal((await full.execute()).reuse,false,'Unexpected unit work cannot be hidden behind a full receipt.');
});

test('instruction-only selections run no test groups and their proof cannot cover application tests',async()=>{
 const selection={mode:'selected',jobs:[],browserGroups:[],backendMode:'none'};
 assert.deepEqual(normalizeSelection(selection),selection);
 const h=selectiveHarness(selection);
 assert.deepEqual(h.receipt.requiredJobs,['guided-forms-and-discovery']);
 assert.equal(h.receipt.backendMode,'none');assert.equal((await h.execute()).reuse,true);
 for(const required of [selected,{mode:'selected',jobs:['build-and-test'],browserGroups:[],backendMode:'unit'},FULL_SELECTION]){
  h.selection=required;assert.equal((await h.execute()).reuse,false);
 }
 const full=harness();full.selection=selection;assert.equal((await full.execute()).reuse,true);
 const missing=selectedNeeds(identity,selection);missing['guided-forms-and-discovery'].result='skipped';
 assert.throws(()=>makeValidationReceipt({context:context(),...identity,runAttempt:1,needs:missing}));
});

test('missing policy producer identities cannot authorize reuse',async()=>{
 for(const key of ['reuseBlobSha','selectorBlobSha','scopeBlobSha']){
  const result=await findReusableValidation({context:context(),...identity,[key]:null,now});
  assert.equal(result.reuse,false,key);
 }
});

test('a complete push or manual source must bind to its exact checked-out source commit',async()=>{
 for(const event of ['push','workflow_dispatch']){
  const h=harness();h.run.event=event;h.run.head_sha=sourceCheckout;h.artifact.workflow_run.head_sha=sourceCheckout;h.receipt.eventName=event;
  assert.equal((await h.execute()).reuse,true,event);
  h.run.head_sha=sourceHead;h.artifact.workflow_run.head_sha=sourceHead;
  assert.equal((await h.execute()).reuse,false,'A non-PR source cannot claim an unrelated checkout');
 }
});

test('PR, manual, non-main and foreign executions never reuse another run',async()=>{
 for(const change of [{eventName:'pull_request'},{eventName:'workflow_dispatch'},{ref:'refs/heads/codex/feature'},
  {sha:'0'.repeat(40)},{payload:{repository:{id:1}}},{repo:{owner:'fork',repo:'ingatlan'}}]){
  const h=harness();Object.assign(h.current,change);assert.equal((await h.execute()).reuse,false);assert.equal(h.calls.length,0);
 }
});

test('missing or expired proofs choose full validation',async()=>{
 for(const mutate of [h=>h.artifacts=[],h=>h.artifact.expired=true,h=>h.artifact.name='different-tree',
  h=>h.artifact.size_in_bytes=65537,h=>h.artifact.size_in_bytes=0,h=>h.artifact.workflow_run.id=h.current.runId]){
  const h=harness();mutate(h);assert.equal((await h.execute()).reuse,false);assert.equal(h.downloads,0);
 }
});

test('proof lookup is bounded and an unrelated recent candidate does not hide an older valid receipt',async()=>{
 const h=harness();h.artifacts=[{...h.artifact,id:902,workflow_run:{...h.artifact.workflow_run,id:899}},h.artifact];
 assert.equal((await h.execute()).reuse,true);
 const bounded=harness();bounded.artifacts=Array.from({length:100},(_,index)=>({...bounded.artifact,id:10000+index,
  workflow_run:{...bounded.artifact.workflow_run,id:10000+index}}));
 assert.equal((await bounded.execute()).reuse,false);
 assert.equal(bounded.calls.filter(row=>row.method==='getWorkflowRun').length,8);
});

test('proof freshness is bounded to24hours, including malformed or future source timestamps',async()=>{
 for(const updated_at of [undefined,'not-a-date','2026',new Date(now+1).toISOString(),new Date(now-MAX_PROOF_AGE_MS-1).toISOString()]){
  const h=harness();h.run.updated_at=updated_at;assert.equal((await h.execute()).reuse,false);assert.equal(h.downloads,0);
 }
 const boundary=harness();boundary.run.updated_at=new Date(now-MAX_PROOF_AGE_MS).toISOString();assert.equal((await boundary.execute()).reuse,true);
});

for(const [label,mutate]of [
 ['fork artifact',h=>h.artifact.workflow_run.head_repository_id=123],
 ['foreign artifact repository',h=>h.artifact.workflow_run.repository_id=123],
 ['artifact/source HEAD mismatch',h=>h.artifact.workflow_run.head_sha='0'.repeat(40)],
 ['fork source run',h=>h.run.head_repository={id:123}],
 ['foreign source repository',h=>h.run.repository={id:123}],
 ['missing source repository',h=>delete h.run.repository],
 ['different workflow',h=>h.run.path='.github/workflows/deploy-dev.yml'],
 ['pull request target',h=>h.run.event='pull_request_target'],
 ['pending run',h=>h.run.status='in_progress'],
 ['failed run',h=>h.run.conclusion='failure'],
 ['skipped run',h=>h.run.conclusion='skipped'],
 ['stale source attempt',h=>h.run.run_attempt=3],
 ['changed producer workflow',h=>h.workflowSha='0'.repeat(40)],
 ['changed producer helper',h=>h.reuseSha='0'.repeat(40)],
 ['changed producer selector',h=>h.selectorSha='0'.repeat(40)],
 ['changed producer change-scope helper',h=>h.scopeSha='0'.repeat(40)]
])test(`untrusted proof falls back to full checks: ${label}`,async()=>{
 const h=harness();mutate(h);assert.equal((await h.execute()).reuse,false);
});

for(const [label,mutate]of [
 ['different tree',h=>h.receipt.tree='0'.repeat(40)],
 ['different workflow blob',h=>h.receipt.workflowBlobSha='0'.repeat(40)],
 ['different policy',h=>h.receipt.policy='old-policy'],
 ['old schema',h=>h.receipt.schemaVersion=1],
 ['old selective schema',h=>h.receipt.schemaVersion=2],
 ['missing backend coverage',h=>delete h.receipt.backendMode],
 ['unknown backend coverage',h=>h.receipt.backendMode='unknown'],
 ['unit coverage relabelled full',h=>h.receipt.backendMode='unit'],
 ['wrong run identity',h=>h.receipt.sourceRunId=901],
 ['wrong run attempt',h=>h.receipt.sourceAttempt=1],
 ['wrong repository',h=>h.receipt.repositoryId='123'],
 ['unexpected field',h=>h.receipt.unknown='ignored-proof'],
 ['nonfull proof chain',h=>h.receipt.mode='reused'],
 ['missing group',h=>h.receipt.requiredJobs.pop()],
 ['missing browser matrix member',h=>h.receipt.browserGroups.pop()],
 ['skipped receipt group',h=>h.receipt.jobResults[REQUIRED_JOBS[0]]='skipped'],
 ['different checkout tree',h=>h.commit.tree.sha='0'.repeat(40)],
 ['wrong checkout commit',h=>h.commit.sha='0'.repeat(40)],
 ['feature HEAD in wrong parent position',h=>h.commit.parents.reverse()],
 ['multiple-parent checkout',h=>h.commit.parents.push({sha:'2'.repeat(40)})],
 ['non-merge unrelated checkout',h=>h.commit.parents=[]]
])test(`a forged or stale receipt cannot replace testing: ${label}`,async()=>{
 const h=harness();mutate(h);assert.equal((await h.execute()).reuse,false);
});

test('actual GitHub job outcomes prove every matrix member, not only receipt assertions',async()=>{
 for(const name of [...REQUIRED_JOB_NAMES,'Plan CI validation','CI validation']){
  const h=harness();h.jobs.find(job=>job.name===name).conclusion='skipped';assert.equal((await h.execute()).reuse,false,name);
 }
 const missing=harness();missing.jobs.pop();assert.equal((await missing.execute()).reuse,false);
 const duplicate=harness();duplicate.jobs.push({...duplicate.jobs[0]});assert.equal((await duplicate.execute()).reuse,false);
});

test('a source rerun started during lookup invalidates the older receipt',async()=>{
 for(const change of [{run_attempt:3,status:'in_progress',conclusion:null},{run_attempt:3,conclusion:'failure'}]){
  const h=harness();h.latestRun={...h.run,...change};assert.equal((await h.execute()).reuse,false);
 }
});

test('ZIP64 receipts work without extraction; malformed, huge and extra archive files do not',async()=>{
 const valid=harness();valid.archive=zip([{name:'receipt.json',value:JSON.stringify(valid.receipt)}],{zip64:true});assert.equal((await valid.execute()).reuse,true);
 for(const archive of [Buffer.from('not a zip'),Buffer.alloc(65537),
  zip([{name:'../receipt.json',value:'{}'}]),zip([{name:'receipt.json',value:'not json'}]),
  zip([{name:'receipt.json',value:'x'.repeat(16385)}]),
  zip([{name:'receipt.json',value:'{}'}],{compression:12}),
  zip([{name:'receipt.json',value:'{}'},{name:'unexpected.txt',value:'extra'}])]){
  const h=harness();h.archive=archive;assert.equal((await h.execute()).reuse,false);
 }
});

test('binary API response views preserve exact bytes and corrupted ZIP checksums are rejected',async()=>{
 const h=harness(),bytes=zip([{name:'receipt.json',value:JSON.stringify(h.receipt)}]);
 h.archive=Uint8Array.from(bytes).buffer;assert.equal((await h.execute()).reuse,true);
 const padded=Buffer.concat([Buffer.alloc(8),bytes,Buffer.alloc(8)]);
 h.archive=new Uint8Array(padded.buffer,padded.byteOffset+8,bytes.length);assert.equal((await h.execute()).reuse,true);
 const broken=Buffer.from(bytes),offset=30+broken.readUInt16LE(26)+broken.readUInt16LE(28);broken[offset+2]^=1;
 h.archive=broken;assert.equal((await h.execute()).reuse,false);
});

test('missing GitHub metadata, artifacts, policy files or checkout commits run full tests',async()=>{
 for(const method of ['listArtifactsForRepo','getWorkflowRun','getContent','downloadArtifact','getCommit','listJobsForWorkflowRun']){
  const h=harness();h.failAt=method;assert.equal((await h.execute()).reuse,false,method);
 }
});

test('missing, failed or skipped full groups cannot create a success receipt',()=>{
 assert.equal(validateJobResults(fullNeeds()),true);
 for(const name of REQUIRED_JOBS)for(const result of [undefined,'skipped','failure','cancelled']){
  const needs=fullNeeds();needs[name]={result};assert.throws(()=>validateJobResults(needs));
  assert.throws(()=>makeValidationReceipt({context:context(),...identity,runAttempt:1,needs}));
 }
});

test('receipt creation rejects reused, failed, mismatched and missing plans',()=>{
 for(const mutate of [needs=>delete needs.plan,needs=>needs.plan.result='failure',needs=>needs.plan.outputs.reuse='true',
  needs=>needs.plan.outputs.tree='0'.repeat(40),needs=>needs.plan.outputs.checkout_sha='0'.repeat(40),
  needs=>needs.plan.outputs.workflow_blob_sha='0'.repeat(40)]){
  const needs=fullNeeds();mutate(needs);assert.throws(()=>makeValidationReceipt({context:context(),...identity,runAttempt:1,needs}));
 }
 for(const runAttempt of [undefined,0,-1,1.5])assert.throws(()=>makeValidationReceipt({context:context(),...identity,runAttempt,needs:fullNeeds()}));
});

test('the final reused gate binds a successful proof to the same current main checkout',()=>{
 assert.deepEqual(validateReusedPlan({context:context(),identity,plan:reusedPlan()}),{sourceRunId:900,sourceAttempt:2,tree:identity.tree});
 for(const field of ['tree','checkout_sha','workflow_blob_sha','source_run_id','source_attempt','reuse','selection']){
  const plan=reusedPlan();plan.outputs[field]='invalid';assert.throws(()=>validateReusedPlan({context:context(),identity,plan}),field);
 }
 const failed=reusedPlan();failed.result='failure';assert.throws(()=>validateReusedPlan({context:context(),identity,plan:failed}));
 assert.throws(()=>validateReusedPlan({context:{...context(),eventName:'workflow_dispatch'},identity,plan:reusedPlan()}));
});

test('the reused aggregate requires its current guided gate and intentional skipped heavy jobs',()=>{
 const needs={...Object.fromEntries(REQUIRED_JOBS.map(name=>[name,{result:'skipped'}])),
  'guided-forms-and-discovery':{result:'success'}};
 assert.equal(validateReusedJobResults(needs),true);
 for(const name of REQUIRED_JOBS)for(const result of [undefined,'failure','cancelled',name==='guided-forms-and-discovery'?'skipped':'success']){
  assert.throws(()=>validateReusedJobResults({...needs,[name]:{result}}),`${name}: ${result}`);
 }
});

test('checkout identity comes from clean committed files and includes the policy producer blobs',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'otthonra-ci-proof-'));
 const git=(...args)=>execFileSync('git',args,{cwd:directory,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try {
  git('init','--quiet');await mkdir(join(directory,'.github/workflows'),{recursive:true});await mkdir(join(directory,'scripts/ci'),{recursive:true});
  await writeFile(join(directory,WORKFLOW_PATH),'name: fixture\n');
  for(const name of ['reuse-validation.mjs','select-tests.mjs','change-scope.mjs'])await writeFile(join(directory,'scripts/ci',name),'// fixture\n');
  await writeFile(join(directory,'.gitignore'),'.local/\n');
  git('add','.');git('-c','user.name=CI fixture','-c','user.email=ci@example.test','commit','--quiet','-m','fixture');
  const result=readCheckoutIdentity(directory);assert.equal(result.checkoutSha,git('rev-parse','HEAD'));
  assert.equal(result.tree,git('rev-parse','HEAD^{tree}'));assert.equal(result.reuseBlobSha,git('rev-parse','HEAD:scripts/ci/reuse-validation.mjs'));
  assert.equal(result.selectorBlobSha,git('rev-parse','HEAD:scripts/ci/select-tests.mjs'));
  assert.equal(result.scopeBlobSha,git('rev-parse','HEAD:scripts/ci/change-scope.mjs'));
  await mkdir(join(directory,'.local'));await writeFile(join(directory,'.local/generated'),'ignored');assert.deepEqual(readCheckoutIdentity(directory),result);
  await writeFile(join(directory,WORKFLOW_PATH),'changed\n');assert.throws(()=>readCheckoutIdentity(directory),/clean tracked checkout/);
 }finally{await rm(directory,{recursive:true,force:true});}
});
