import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {validateLoadOptions,buildTypingSchedule,streetRequestPath,latencySummary,loadStreetCorpus,runStreetLoad,loadReportMarkdown,parseLoadArguments} from '../scripts/benchmarks/street-load.mjs';
import {validateBenchmarkEnvironment,parseCgroupSnapshot,benchmarkMarkdown} from '../scripts/benchmarks/run-street-benchmark.mjs';

const baseUrl='http://127.0.0.1:18763';
const env={ConnectionStrings__MySql:'Server=127.0.0.1;Port=3306;Database=otthonra_perf;User=otthonra;Password=ci-only;SslMode=None;AllowPublicKeyRetrieval=True'};
const corpus=[{scope:'city',endpoint:'streets',locationId:'city:Debrecen',text:'Hatvan utca'},
 {scope:'global',endpoint:'locations',text:'Debrecen Hatvan'}];
const validResponse=()=>new Response(JSON.stringify({items:[{id:'street:111111111111111111111111',label:'Debrecen, Hatvan utca'}]}),{headers:{'Content-Type':'application/json'}});

test('load targets are bounded loopback reads, never a cloud URL or credentials',()=>{
 for(const url of ['https://127.0.0.1:3000','https://otthonra-dev-120611818277.web.app','http://127.0.0.1.evil.invalid:3000','http://user:pass@localhost:3000','http://127.0.0.1:3000/api','http://localhost:3000/?x=1'])
  assert.throws(()=>validateLoadOptions({baseUrl:url}),/loopback/);
 for(const input of [{users:[301]},{users:[10,10]},{stageSeconds:16},{timeoutMs:5001},{workloads:['write']},{seed:0}])
  assert.throws(()=>validateLoadOptions({baseUrl,...input}));
 const options=validateLoadOptions({baseUrl});assert.deepEqual(options.users,[10,50,100,300]);assert.equal(options.stageSeconds,12);
 assert.throws(()=>parseLoadArguments(['--base-url',baseUrl,'--output','a.json','--base-url',baseUrl]),/duplicate/);
});

test('the orchestrator can only use the isolated fixed database and local image',()=>{
 assert.equal(validateBenchmarkEnvironment(env).image,'otthonra-street-benchmark:ci');
 for(const connection of [env.ConnectionStrings__MySql.replace('127.0.0.1','sql.example.invalid'),env.ConnectionStrings__MySql.replace('otthonra_perf','otthonra_prod'),env.ConnectionStrings__MySql+';UnixSocket=/cloudsql/private'])
  assert.throws(()=>validateBenchmarkEnvironment({...env,ConnectionStrings__MySql:connection}),/disposable/);
 assert.throws(()=>validateBenchmarkEnvironment({...env,OTTHONRA_BENCHMARK_IMAGE:'gcr.io/cloud/app:prod'}),/local benchmark image/);
});

test('typing demand is deterministic and independent of server speed, with debounce and bounded users',()=>{
 const input={users:100,stageSeconds:12,seed:20261128,workload:'mixed',corpus};
 const events=buildTypingSchedule(input);assert.deepEqual(events,buildTypingSchedule(input));
 assert.ok(events.length>100);assert.ok(events.length<100*12*3,'keystrokes are coalesced, not sent one by one');
 assert.ok(events.every((event,index)=>event.at>=0&&event.at<12000&&event.user>=0&&event.user<100&&(!index||event.at>=events[index-1].at)));
 assert.ok(events.every(event=>event.path.startsWith('/api/')&&new URL(event.path,baseUrl).searchParams.get('q').length>=2));
 const first=streetRequestPath(corpus[0],'Hat');assert.match(first,/limit=12/);assert.match(first,/locationId=city/);
 assert.match(streetRequestPath(corpus[1]),/kind=search/);
});

test('the varied workload streams the complete pinned dataset without retaining every street',async()=>{
 const source=await loadStreetCorpus();assert.equal(source.streetCount,123354);assert.match(source.datasetVersion,/^[a-f0-9]{64}$/);
 assert.ok(source.entries.length>=1000&&source.entries.length<=5000);
 assert.ok(new Set(source.entries.filter(x=>x.locationId).map(x=>x.locationId)).size>100);
 assert.ok(source.entries.some(x=>x.endpoint==='locations')&&source.entries.some(x=>x.endpoint==='streets'));
});

test('percentiles, cgroup counters and report labels keep memory and throughput meanings distinct',()=>{
 assert.deepEqual(latencySummary([1,2,3,4,100]),{count:5,p50:3,p95:100,p99:100,max:100});
 assert.equal(latencySummary([]).p95,null);
 assert.deepEqual(parseCgroupSnapshot('104857600\n209715200\nusage_usec 1500000\nnr_throttled 7\nthrottled_usec 30000\n'),
  {memoryCurrentBytes:104857600,memoryPeakBytes:209715200,cpuUsageUsec:1500000,throttledUsec:30000,throttledPeriods:7});
 const text=benchmarkMarkdown({environment:{hostCpuCount:4,commit:'abc',sourceTree:'def'},catalogue:[],startup:[{kind:'existing-database',attempt:1,readyMs:21000,metrics:{memoryCurrentBytes:104857600,memoryPeakBytes:209715200}}]});
 assert.match(text,/1\/1.*20-second/);assert.match(text,/not a Cloud Run/);assert.match(text,/No catalogue measurement completed/);
 assert.match(text,/whole Git tree/);
});

test('issued, successful, failed and skipped demand reconcile using the real scheduler',async()=>{
 const calls=[];
 const report=await runStreetLoad({baseUrl,users:[10],stageSeconds:2,workloads:['mixed'],corpus,timeoutMs:1000,
  fetchImpl:async(url,options)=>{calls.push({url,options});return validResponse();}});
 const stage=report.stages[0];assert.ok(stage.issuedRequests>0);assert.equal(stage.failedRequests,0);
 assert.equal(stage.plannedRequests,stage.issuedRequests+stage.busySkipped+stage.lateSkipped);
 assert.equal(stage.issuedRequests,stage.successfulRequests+stage.failedRequests);
 assert.equal(stage.responseTimeMs.count,stage.issuedRequests);
 assert.equal(calls.length,stage.issuedRequests+2,'two explicit preflight reads are not counted as load');
 assert.ok(calls.every(call=>call.options.method==='GET'&&call.options.redirect==='error'&&!call.options.headers.Authorization));
 assert.match(loadReportMarkdown(report),/Busy skipped/);assert.match(loadReportMarkdown(report),/not.*simultaneous HTTP/i);
});

test('timeouts are counted, bounded and included rather than reported as successful responses',async()=>{
 let count=0;
 const report=await runStreetLoad({baseUrl,users:[10],stageSeconds:2,workloads:['hot'],corpus,timeoutMs:100,
  fetchImpl:async(_url,{signal})=>{if(++count<=2)return validResponse();return new Promise((_resolve,reject)=>{
   signal.addEventListener('abort',()=>reject(new DOMException('cancelled','AbortError')),{once:true});
  });}});
 const stage=report.stages[0];assert.ok(stage.failedRequests>0);assert.equal(stage.successfulRequests,0);
 assert.equal(stage.errorCounts.timeout,stage.failedRequests);assert.equal(stage.responseTimeMs.count,stage.failedRequests);
 assert.equal(stage.plannedRequests,stage.issuedRequests+stage.busySkipped+stage.lateSkipped);
});

test('the workflow is separate, bounded and never requests cloud credentials or publishes raw logs',async()=>{
 const workflow=await readFile(new URL('../.github/workflows/street-performance.yml',import.meta.url),'utf8');
 assert.match(workflow,/workflow_dispatch:/);assert.match(workflow,/pull_request:\s+paths:/);
 assert.match(workflow,/contents: read/);assert.doesNotMatch(workflow,/id-token:|pull_request_target:|google-github-actions|workload_identity_provider|GCP_DEV_CONFIG/);
 assert.match(workflow,/mysql:8\.4/);assert.match(workflow,/timeout-minutes: 25/);
 assert.match(workflow,/\.local\/street-performance\/\*\.json/);assert.match(workflow,/\.local\/street-performance\/\*\.md/);
 assert.doesNotMatch(workflow,/\.local\/street-performance\/\*\.log/);
 const runner=await readFile(new URL('../scripts/benchmarks/run-street-benchmark.mjs',import.meta.url),'utf8');
 assert.match(runner,/--cpus=1/);assert.match(runner,/--memory=512m/);assert.match(runner,/sampleFailure=error/);
 assert.doesNotMatch(runner,/console\.(?:log|error)\([^\n]*(?:connection|apiEnv|\.Config\.Env)/);
});
