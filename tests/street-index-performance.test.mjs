import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {BASELINE_COMMIT,validateSample,summarize,verifyParity,markdown} from '../scripts/benchmarks/compare-street-index.mjs';

function sample(load=100){return {
 schemaVersion:1,count:123354,datasetVersion:'e397f60ecfbbd8c0708137d9f87e19bb3f6634917a3cab7b594f6c1d1ff7a0a7',
 catalogueHash:'a'.repeat(64),resultHash:'b'.repeat(64),queryCount:272,
 cold:{loadMs:load,cpuMs:80,allocatedBytes:100000,heapBeforeBytes:10000,heapAfterCollectionBytes:20000,retainedHeapDeltaBytes:10000,workingSetBeforeCollectionBytes:100000,workingSetAfterCollectionBytes:80000},
 warm:{elapsedMs:5000,cpuMs:4000,operations:100,operationsPerSecond:20,latencyP50Ms:1,latencyP95Ms:2,latencyP99Ms:3,allocatedBytes:5000,resultCount:1000}
};}
test('benchmark requires the complete pinned production catalogue and corpus',()=>{
 assert.equal(validateSample(sample()).count,123354);
 for(const change of [{count:3},{datasetVersion:'unknown'},{queryCount:1},{catalogueHash:'x'.repeat(64)},{resultHash:'abc'}])
  assert.throws(()=>validateSample({...sample(),...change}));
});
test('cold and warm measurements must be finite complete and nonnegative',()=>{
 for(const section of ['cold','warm'])for(const key of Object.keys(sample()[section])){
  for(const bad of [undefined,-1,Infinity,NaN]){
   const value=sample();value[section][key]=bad;assert.throws(()=>validateSample(value));
  }
 }
 const empty=sample();empty.warm.operations=0;assert.throws(()=>validateSample(empty));
});
test('summary requires three fresh samples and reports their medians without performance thresholds',()=>{
 assert.equal(summarize([sample(200),sample(100),sample(300)]).cold.loadMs,200);
 assert.equal(summarize([sample(9000),sample(10000),sample(11000)]).cold.loadMs,10000);
 assert.throws(()=>summarize([sample()]));
});
test('candidate may pass only when all six catalogue and ordered-result fingerprints match',()=>{
 const groups={baseline:{samples:[sample(),sample(),sample()]},candidate:{samples:[sample(),sample(),sample()]}};
 assert.equal(verifyParity(groups).queryCount,272);
 for(const field of ['catalogueHash','resultHash','queryCount','datasetVersion','count']){
  const changed=structuredClone(groups);changed.candidate.samples[2][field]=field.endsWith('Hash')?'c'.repeat(64):'wrong';
  assert.throws(()=>verifyParity(changed));
 }
 const missing=structuredClone(groups);missing.candidate.samples.pop();assert.throws(()=>verifyParity(missing));
});
test('summary labels cumulative allocations, after-GC memory and the limits of a catalogue-only benchmark',()=>{
 const summary=summarize([sample(),sample(),sample()]);
 const text=markdown({groups:{baseline:{summary},candidate:{summary}},parity:{queryCount:272}});
 for(const required of ['not the whole API/Cloud Run startup','cumulative allocations','after full GC','not restricted','not concurrent browser or HTTP capacity','Build/generation work'])assert.ok(text.includes(required));
 assert.ok(!text.includes('Google Cloud measured startup'));
});
test('workflow pins the old source and uses three bounded fresh-process pairs without cloud operations',async()=>{
 const [workflow,runner,probe]=await Promise.all([
  readFile(new URL('../.github/workflows/street-index-performance.yml',import.meta.url),'utf8'),
  readFile(new URL('../scripts/benchmarks/compare-street-index.mjs',import.meta.url),'utf8'),
  readFile(new URL('../backend/Otthonra.StreetIndexBenchmarks/Program.cs',import.meta.url),'utf8')]);
 assert.ok(workflow.includes(`ref: ${BASELINE_COMMIT}`));assert.ok(workflow.includes('pull_request:'));
 assert.ok(workflow.includes('timeout-minutes: 15'));assert.ok(workflow.includes('actions/upload-artifact@v4'));
 assert.ok(workflow.includes('persist-credentials: false'));assert.ok(!workflow.includes('id-token: write'));
 // Changes to unrelated API handlers or database tests do not alter this
 // catalogue-only probe. Its real build/data/runtime dependencies still do.
 assert.ok(!workflow.includes("- 'backend/**'"));
 for(const path of ['backend/Otthonra.Api/StreetCatalog.cs','backend/Otthonra.Api/Otthonra.Api.csproj',
  'backend/Otthonra.StreetIndex/**','backend/Otthonra.StreetIndexBenchmarks/**',
  'dist/data/streets.json.gz','dist/data/settlements.json','data/streets/**','global.json']){
  assert.equal(workflow.split(`- '${path}'`).length-1,2,`${path} must trigger both supported automatic events`);
 }
 for(const forbidden of ['gcloud ','docker ','ConnectionStrings__','workflow_dispatch: inputs','filter: blob'])assert.ok(!workflow.includes(forbidden));
 assert.ok(runner.includes('round<3'));assert.ok(runner.includes('timeout:90000'));
 assert.ok(runner.includes('OTTHONRA_STARTUP_DIAGNOSTICS:\'false\''));
 assert.ok(probe.includes('TimeSpan.FromSeconds(5)'));assert.ok(probe.includes('StreetCatalog.Search'));
 assert.ok(probe.includes('StreetCatalog.All'));assert.ok(probe.includes('IncrementalHash'));
});
