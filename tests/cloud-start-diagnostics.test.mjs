import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {inspectColdStartTarget,inspectColdStartMetadata,coldStartRunnerInfo,fetchColdStartResponse,updateColdStartScaling,runColdStart,analyzeColdStartEvidence,sanitizeStartupDiagnostic,sanitizeStartupSystemEvent,parseColdStartArguments,coldStartMarkdown,coldStartSucceeded,googleCloudFailure,readColdStartLogs,collectSavedColdStart} from '../scripts/gcp/cold-start-dev.mjs';

const config={projectId:'ingatlan-513620',projectNumber:'120611818277',region:'europe-west1',
 serviceName:'otthonra-api-dev',registry:'otthonra-dev',sqlInstance:'otthonra-mysql-dev',
 connectionName:'ingatlan-513620:europe-west1:otthonra-mysql-dev',databaseName:'otthonra_dev',databaseUser:'otthonra_dev',
 mysqlSecret:'otthonra-mysql-dev',jwtSecret:'otthonra-jwt-dev',siteId:'otthonra-dev-120611818277',
 runtimeServiceAccount:'otthonra-runtime-dev@ingatlan-513620.iam.gserviceaccount.com',
 deployServiceAccount:'otthonra-deploy-dev@ingatlan-513620.iam.gserviceaccount.com',
 workloadIdentityProvider:'projects/120611818277/locations/global/workloadIdentityPools/otthonra-dev/providers/github'};
const revision='otthonra-api-dev-dev-20261128220000-12345', instance='b'.repeat(64), runId='c'.repeat(32), nonce='a'.repeat(24);
const origin='https://otthonra-api-dev-120611818277.europe-west1.run.app';
const privateMarker='private-value-never-write-this';
const clone=value=>structuredClone(value);
const iso=milliseconds=>new Date(milliseconds).toISOString();

function serviceFixture(){return {
 metadata:{name:config.serviceName,namespace:config.projectNumber,generation:1,labels:{app:'otthonra',environment:'dev','managed-by':'otthonra-bootstrap','cloud.googleapis.com/location':config.region},
  annotations:{'run.googleapis.com/minScale':'0','run.googleapis.com/maxScale':'2'}},
 spec:{template:{metadata:{annotations:{'autoscaling.knative.dev/minScale':'0','autoscaling.knative.dev/maxScale':'2'}},
  spec:{containers:[{name:'api',env:[{name:'OTTHONRA_STARTUP_DIAGNOSTICS',value:'true'},{name:'Jwt__Key',value:privateMarker}]}]}},
  traffic:[{latestRevision:true,percent:100},{revisionName:revision,percent:0,tag:'fh-retained'}]},
 status:{url:origin,latestReadyRevisionName:revision,latestCreatedRevisionName:revision,observedGeneration:1,conditions:[{type:'Ready',status:'True'}],
  traffic:[{revisionName:revision,percent:100},{revisionName:revision,percent:0,tag:'fh-retained',url:'https://fh-retained---example.run.app'}]}
};}
function resource(){return {type:'cloud_run_revision',labels:{project_id:config.projectId,service_name:config.serviceName,location:config.region,revision_name:revision}};}
function record(family,timestamp,extra={}){return {timestamp,resource:resource(),labels:{instanceId:instance},logName:`projects/${config.projectId}/logs/run.googleapis.com%2F${family}`,...extra};}
function logFixture(probeNonce=nonce,started=Date.parse('2026-11-28T22:00:00Z')){
 const request=record('requests',iso(started),{httpRequest:{requestMethod:'GET',requestUrl:`${origin}/api/health?otthonra_cold_probe=${probeNonce}`,status:200,latency:'21.0s',remoteIp:privateMarker,userAgent:privateMarker}});
 const diagnostic=(phase,event,offset,elapsed)=>record('stdout',iso(started+offset),{jsonPayload:{diagnostic:'otthonra-startup-v1',runId,phase,event,elapsedMs:elapsed,durationMs:null,managedMemoryBytes:123456,
  privateAddress:privateMarker,connectionString:privateMarker,exceptionMessage:privateMarker}});
 return {requestRows:[request],instanceRows:[
  record('varlog%2Fsystem',iso(started+35),{textPayload:'Starting new instance. Reason: AUTOSCALING - Instance started due to incoming requests.'}),
  diagnostic('process.main-enter','mark',5200,0),
  diagnostic('host.started','mark',19000,13800)
 ]};
}

function forcedStartupFixture(probeNonce=nonce,started=Date.parse('2026-11-28T22:00:00Z')){
 const logs=logFixture(probeNonce,started),main=clone(logs.instanceRows[1]),host=clone(logs.instanceRows[2]);
 logs.requestRows[0].timestamp=iso(started+32);logs.requestRows[0].httpRequest.latency='0.055022247s';
 logs.instanceRows[0].timestamp=iso(started-2800);
 main.timestamp=iso(started-1300);host.timestamp=iso(started+3500);host.jsonPayload.elapsedMs=4800;
 logs.instanceRows=[logs.instanceRows[0],
  record('stdout',iso(started-2400),{textPayload:'The proxy has started successfully and is ready for new connections!'}),
  record('varlog%2Fsystem',iso(started-1700),{textPayload:'STARTUP HTTP probe succeeded after 2 attempts for container "cloud-sql-proxy" on port 9090 path "/startup".'}),
  main,host,
  record('varlog%2Fsystem',iso(started+4600),{textPayload:'STARTUP HTTP probe succeeded after 7 attempts for container "api" on port 8080 path "/api/health".'})
 ];
 return {measurement:{startedAt:iso(started-20000),activation:{startedAt:iso(started-5000),source:'before-automatic-scaling-restore'},
  request:{startedAt:iso(started),clientElapsedMs:4703.2,status:200,ready:true}},...logs};
}

function harness({requestError=false,logsError=false,preflightError=false,mutationError=false,evidence='cold',changeTraffic=false}={}){
 let clock=Date.parse('2026-11-28T22:00:00Z'), requestStart=clock,probeNonce,fetches=0,describes=0;
 const state=serviceFixture(),updates=[],writes=[],filters=[];
 const hooks={config,
  describeService:async()=>{describes++;return clone(state);},
  updateScaling:async(_config,value)=>{
   updates.push(value);clock+=100;state.metadata.generation++;state.status.observedGeneration=state.metadata.generation;
   if(value==='0'){
    state.metadata.annotations['run.googleapis.com/scalingMode']='manual';
    state.metadata.annotations['run.googleapis.com/manualInstanceCount']='0';
    if(mutationError)throw new Error('Controlled update failure');
   }else{
    state.metadata.annotations['run.googleapis.com/scalingMode']='automatic';
    delete state.metadata.annotations['run.googleapis.com/manualInstanceCount'];
    if(evidence==='forced')await hooks.sleep(3000);
   }
   if(changeTraffic&&value==='0')state.status.traffic[0].revisionName='otthonra-api-dev-unexpected';
  },
  sleep:async milliseconds=>{clock+=milliseconds;},now:()=>new Date(clock),monotonic:()=>clock,
  writeReport:async(report,snapshot)=>{writes.push({report:clone(report),snapshot:clone(snapshot)});},
  fetchResponse:async(url,options)=>{
   fetches++;assert.equal(state.metadata.annotations['run.googleapis.com/scalingMode'],'automatic');
   assert.ok(updates.includes('0')&&updates.includes('auto'),'restoration occurs before the only HTTP request');
   const parsed=new URL(url);assert.equal(parsed.origin,origin);assert.equal(parsed.pathname,'/api/health');assert.ok(options.signal);
   probeNonce=parsed.searchParams.get('otthonra_cold_probe');requestStart=clock;clock+=evidence==='forced'?4703.2:21000;
   if(requestError)throw new Error('Controlled request failure');
   return {status:200,health:{status:'ready',deployment:'test'}};
  },
  readLogs:async(_config,filter)=>{
   filters.push(filter);if((logsError&&fetches>0)||(preflightError&&fetches===0))throw new Error('Controlled logs permission failure');
   const records=evidence==='forced'?forcedStartupFixture(probeNonce,requestStart):logFixture(probeNonce,requestStart);
   if(evidence==='warm')records.instanceRows=[];
   return filter.includes('labels.instanceId=')?records.instanceRows:records.requestRows;
  }
 };
 return {hooks,state,updates,writes,filters,get fetches(){return fetches;},get describes(){return describes;}};
}

test('only the existing owned TEST service with explicit diagnostics and minimum zero can be stopped',()=>{
 const valid=serviceFixture(),target=inspectColdStartTarget(config,valid);
 assert.equal(target.revisionName,revision);assert.equal(target.origin,origin);assert.equal(target.tagCount,1);
 for(const change of [
  service=>service.metadata.labels.environment='prod',
  service=>service.metadata.namespace='999999999999',
  service=>service.metadata.annotations['run.googleapis.com/minScale']='1',
  service=>service.spec.template.metadata.annotations['autoscaling.knative.dev/minScale']='1',
  service=>service.spec.template.spec.containers[0].env[0].value='false',
  service=>service.metadata.annotations['run.googleapis.com/scalingMode']='manual',
  service=>service.status.latestCreatedRevisionName='otthonra-api-dev-pending'
 ]){const value=clone(valid);change(value);assert.throws(()=>inspectColdStartTarget(config,value));}
 assert.throws(()=>inspectColdStartTarget({...config,projectId:'other-project-123'},valid));
 const arbitrary=clone(valid);arbitrary.status.url='https://production.example.invalid';
 assert.equal(inspectColdStartTarget(config,arbitrary).origin,origin,'the probe URL is derived from fixed selectors, not arbitrary service text');
});

test('tag-only revisions and split traffic cannot masquerade as a controllable direct-service target',()=>{
 const tagsOnly=serviceFixture();tagsOnly.status.traffic=[{revisionName:revision,tag:'fh-retained',percent:0}];
 assert.throws(()=>inspectColdStartTarget(config,tagsOnly));
 const split=serviceFixture();split.status.traffic=[{revisionName:revision,percent:50},{revisionName:'otthonra-api-dev-other',percent:50}];
 assert.throws(()=>inspectColdStartTarget(config,split));
 const different=serviceFixture();different.status.traffic[0].revisionName='otthonra-api-dev-older';
 assert.throws(()=>inspectColdStartTarget(config,different));
});

test('cold proof correlates the exact request, instance, new system startup and one complete diagnostic run',()=>{
 const target=inspectColdStartTarget(config,serviceFixture()),logs=logFixture();
 const evidence=analyzeColdStartEvidence({target,nonce,...logs});
 assert.equal(evidence.coldConfirmed,true);assert.equal(evidence.serverLatencyMs,21000);
 assert.equal(evidence.instanceId,instance);assert.deepEqual(evidence.runIds,[runId]);
 assert.equal(evidence.diagnostics.length,2);
 assert.doesNotMatch(JSON.stringify(evidence),new RegExp(privateMarker));
});

test('an old, different, incomplete or forged application startup cannot prove a new cold instance',()=>{
 const target=inspectColdStartTarget(config,serviceFixture());
 const changes=[
  logs=>logs.requestRows[0].httpRequest.requestUrl=`${origin}/api/health?otthonra_cold_probe=wrong`,
  logs=>logs.instanceRows[0].labels.instanceId='d'.repeat(64),
  logs=>logs.instanceRows[0].timestamp='2026-11-28T21:59:00.000Z',
  logs=>logs.instanceRows.splice(2,1),
  logs=>logs.instanceRows[0].logName=`projects/${config.projectId}/logs/run.googleapis.com%2Fstdout`,
  logs=>logs.instanceRows[2].timestamp='2026-11-28T21:59:00.000Z',
  logs=>logs.instanceRows[2].jsonPayload.runId='e'.repeat(32),
  logs=>logs.requestRows.push(clone(logs.requestRows[0]))
 ];
 for(const change of changes){const logs=logFixture();change(logs);assert.equal(analyzeColdStartEvidence({target,nonce,...logs}).coldConfirmed,false);}
});

test('diagnostic export includes only bounded counters and labels, never raw private fields',()=>{
 const row=logFixture().instanceRows[1];
 row.jsonPayload.durationMs=-5;row.jsonPayload.cpuDurationMs='private-value-never-write-this';row.jsonPayload.allocatedBytes=Infinity;
 const sanitized=sanitizeStartupDiagnostic(row);
 assert.equal(sanitized.phase,'process.main-enter');assert.equal(sanitized.managedMemoryBytes,123456);
 assert.equal(sanitized.durationMs,undefined);assert.equal(sanitized.cpuDurationMs,undefined);assert.equal(sanitized.allocatedBytes,undefined);
 assert.doesNotMatch(JSON.stringify(sanitized),new RegExp(privateMarker));
 assert.equal(sanitizeStartupDiagnostic({...row,jsonPayload:{...row.jsonPayload,runId:'unsafe run'}}),null);
});

test('system and proxy milestones are exported as fixed events without raw free text',()=>{
 const started=iso(Date.parse('2026-11-28T22:00:00Z'));
 const proxy=record('stdout',started,{jsonPayload:{message:'The proxy has started successfully and is ready for new connections!',privateValue:privateMarker}});
 assert.deepEqual(sanitizeStartupSystemEvent(proxy),{timestamp:started,event:'sql-proxy.ready'});
 const probe=record('varlog%2Fsystem',started,{textPayload:'STARTUP HTTP probe succeeded after 2 attempts for container "cloud-sql-proxy" on port 9090 path "/startup".'});
 assert.deepEqual(sanitizeStartupSystemEvent(probe),{timestamp:started,event:'sql-proxy.startup-probe-ready',attempts:2});
 assert.equal(sanitizeStartupSystemEvent(record('stdout',started,{textPayload:privateMarker})),null);
});

test('the complete probe stops once, restores before one read and preserves routing and rev without leaking configuration',async()=>{
 const h=harness(),before=clone(h.state.status.traffic),report=await runColdStart(h.hooks);
 assert.equal(report.completed,true);assert.equal(report.coldConfirmed,true);assert.equal(report.request.ready,true);
 assert.equal(report.request.clientElapsedMs,21000);assert.equal(h.fetches,1);
 assert.deepEqual(h.updates,['0','auto']);assert.deepEqual(h.state.status.traffic,before);
 for(const key of ['automatic','revisionUnchanged','trafficUnchanged','minInstancesUnchanged','maxInstancesUnchanged','controlPlaneReady'])assert.equal(report.restore[key],true);
 assert.equal(report.restore.before.serviceMaxInstances,'2');assert.equal(report.restore.after.revisionMaxInstances,'2');
 assert.ok(h.writes.length>=2);assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
 assert.match(coldStartMarkdown(report),/IGAZOLT HIDEGINDÍTÁS/);
});

test('a warm or incomplete log result is explicitly inconclusive even after stopping and waiting',async()=>{
 const h=harness({evidence:'warm'}),report=await runColdStart(h.hooks);
 assert.equal(report.completed,true);assert.equal(report.coldConfirmed,false);assert.equal(report.restore.automatic,true);
 assert.equal(h.fetches,1);assert.deepEqual(h.updates,['0','auto']);
 assert.match(coldStartMarkdown(report),/NEM IGAZOLT/);
});

test('request failure is recorded without retrying the measured HTTP operation',async()=>{
 const h=harness({requestError:true}),report=await runColdStart(h.hooks);
 assert.equal(h.fetches,1);assert.equal(report.request.ready,false);assert.equal(report.request.status,null);
 assert.equal(report.restore.automatic,true);assert.deepEqual(h.updates,['0','auto']);
});

test('mutation and log failures still restore normal scaling and persist a failure report',async()=>{
 for(const options of [{mutationError:true},{logsError:true}]){
  const h=harness(options);await assert.rejects(runColdStart(h.hooks));
  assert.ok(h.updates.includes('0'));assert.ok(h.updates.includes('auto'));
  assert.equal(h.state.metadata.annotations['run.googleapis.com/scalingMode'],'automatic');
  assert.equal(h.writes.at(-1).report.restore.automatic,true);assert.ok(h.writes.at(-1).report.failure);
 }
});

test('an uncertain zero-scaling command is compensated even when the next read still reports automatic',async()=>{
 const h=harness(),update=h.hooks.updateScaling;
 h.hooks.updateScaling=async(input,value)=>{
  if(value==='0'){
   h.updates.push(value);
   throw new Error('Controlled transport failure before the new scaling state is visible');
  }
  return update(input,value);
 };
 await assert.rejects(runColdStart(h.hooks));
 assert.deepEqual(h.updates,['0','auto'],'issue a compensating auto command despite an apparently unchanged state');
 assert.equal(h.fetches,0);assert.equal(h.state.metadata.annotations['run.googleapis.com/scalingMode'],'automatic');
 assert.equal(h.writes.at(-1).report.restore.automatic,true);
 assert.ok(h.writes.at(-1).report.failure);
});

test('concurrent routing changes abort the measurement while still restoring availability without rewriting traffic',async()=>{
 const h=harness({changeTraffic:true});
 await assert.rejects(runColdStart(h.hooks));
 assert.equal(h.fetches,0);assert.deepEqual(h.updates,['0','auto']);
 assert.equal(h.state.metadata.annotations['run.googleapis.com/scalingMode'],'automatic');
 assert.equal(h.state.status.traffic[0].revisionName,'otthonra-api-dev-unexpected');
 assert.equal(h.writes.at(-1).report.restore.automatic,true);
 assert.equal(h.writes.at(-1).report.restore.trafficUnchanged,false);
});

test('interruption during the quiet period restores auto and never sends a probe',async()=>{
 const h=harness(),controller=new AbortController(),sleep=h.hooks.sleep;
 h.hooks.signal=controller.signal;
 h.hooks.sleep=async milliseconds=>{await sleep(milliseconds);controller.abort();};
 await assert.rejects(runColdStart(h.hooks),/megszakítás/);
 assert.deepEqual(h.updates,['0','auto']);assert.equal(h.fetches,0);
 assert.equal(h.writes.at(-1).report.restore.automatic,true);
});

test('a successful earlier restoration cannot hide a failed final verification',async()=>{
 const h=harness(),describe=h.hooks.describeService,logs=h.hooks.readLogs;
 let finalVerification=false,failedChecks=0;
 h.hooks.describeService=async(...args)=>{
  if(finalVerification){failedChecks++;throw new Error('Controlled final verification failure');}
  return describe(...args);
 };
 h.hooks.readLogs=async(...args)=>{
  const rows=await logs(...args);
  if(args[1].includes('labels.instanceId='))finalVerification=true;
  return rows;
 };
 const report=await runColdStart(h.hooks);
 assert.equal(report.completed,true);assert.equal(report.coldConfirmed,true);
 assert.equal(failedChecks,3);assert.deepEqual(h.updates,['0','auto']);
 assert.equal(report.restore.automatic,false);assert.equal(report.restore.revisionUnchanged,false);
 assert.equal(report.restore.trafficUnchanged,false);assert.ok(report.restore.failure);assert.ok(report.failure);
 assert.equal(h.writes.at(-1).report.restore.automatic,false);
 assert.ok(h.writes.at(-1).report.restore.failure);
 assert.match(coldStartMarkdown(report),/visszaállítás nem igazolt/);
});

test('explicit mode is required and all actual network and gcloud operations remain bounded',async()=>{
 assert.equal(parseColdStartArguments(['--inspect']).mode,'inspect');
 assert.equal(parseColdStartArguments(['--collect']).mode,'collect');
 assert.equal(parseColdStartArguments(['--config','private-config.json','--run']).configPath,'private-config.json');
 for(const args of [[],['--run','--inspect'],['--run','--collect'],['--collect','--inspect'],['--config'],['--url','https://elsewhere.invalid']])assert.throws(()=>parseColdStartArguments(args));
 const source=await readFile(new URL('../scripts/gcp/cold-start-dev.mjs',import.meta.url),'utf8');
 assert.match(source,/redirect:'error'/);assert.match(source,/AbortSignal\.timeout\(55000\)/);
 assert.match(source,/if\(!coldStartSucceeded\(report\)\)process\.exitCode=1/);
 assert.doesNotMatch(source,/remove-tags|clear-tags|update-traffic|sql.*instances.*stop|set-iam-policy|secrets.*versions.*access/);
 assert.doesNotMatch(source,/console\.(?:log|error)\([^\n]*(?:service\)|config\)|snapshot\)|error\.stack)/);
});

test('logging failures are checked before any service mutation or HTTP probe',async()=>{
 const h=harness({preflightError:true});
 await assert.rejects(runColdStart(h.hooks));
 assert.equal(h.fetches,0);assert.deepEqual(h.updates,[]);
 assert.equal(h.state.metadata.annotations['run.googleapis.com/scalingMode'],undefined);
});

test('Google CLI errors retain actionable categories and exit codes without raw output, arguments or secrets',()=>{
 const cases=[
  [{code:1,stderr:`ERROR: (gcloud.logging.read) PERMISSION_DENIED: Permission logging.logEntries.list denied for ${privateMarker}`},'permission'],
  [{code:1,stderr:`ERROR: UNAUTHENTICATED ${privateMarker}`},'authentication'],
  [{code:2,stderr:`ERROR: (gcloud.logging.read) unrecognized arguments: ${privateMarker}`},'syntax'],
  [{code:'ETIMEDOUT',killed:true,signal:'SIGTERM',stderr:privateMarker},'timeout'],
  [{code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',stdout:privateMarker,stderr:privateMarker},'output_limit'],
  [{code:1,stderr:`ERROR: UNAVAILABLE: connection refused ${privateMarker}`},'network'],
  [{code:1,stderr:`ERROR: RESOURCE_EXHAUSTED: quota ${privateMarker}`},'quota'],
  [{code:1,stderr:`ERROR: NOT_FOUND: ${privateMarker}`},'not_found'],
  [{code:1,stderr:privateMarker,message:privateMarker},'failed']
 ];
 for(const [input,category] of cases){
  const error=googleCloudFailure(input,['logging','read',privateMarker]);
  assert.ok(error instanceof Error);assert.equal(error.category,category);
  assert.doesNotMatch(error.message,new RegExp(privateMarker));
  assert.doesNotMatch(JSON.stringify(error),new RegExp(privateMarker));
  if(Number.isInteger(input.code)&&input.code>=0&&input.code<=255)assert.equal(error.exitCode,input.code);
  else assert.equal(error.exitCode,undefined);
 }
 const unknown=googleCloudFailure({code:99999,stderr:privateMarker},['logging','read',privateMarker]);
 assert.equal(unknown.exitCode,undefined);
});

test('Cloud Logging reads use a bounded projected JSON command without a silently ignored freshness limit',async()=>{
 const filter=`resource.type="cloud_run_revision" AND timestamp>="2026-11-28T22:00:00.000Z" AND timestamp<="2026-11-28T22:01:00.000Z"`;
 let captured;
 const rows=await readColdStartLogs(config,filter,{execute:async(file,args,options)=>{captured={file,args,options};return {stdout:'[]'};}});
 assert.deepEqual(rows,[]);assert.equal(captured.file,'gcloud');
 assert.deepEqual(captured.args.slice(0,3),['logging','read',filter]);
 assert.ok(!captured.args.some(arg=>arg.startsWith('--freshness')),'explicit absolute timestamps constrain ascending reads');
 const format=captured.args.find(arg=>arg.startsWith('--format='));
 assert.ok(format?.startsWith('--format=json('),'only required log fields are projected');
 assert.ok(format.includes('timestamp'));assert.ok(format.includes('instanceId'));
 assert.ok(captured.options.timeout>0&&captured.options.timeout<=60000);
 assert.ok(captured.options.maxBuffer>0&&captured.options.maxBuffer<=4*1024*1024);
 assert.ok(captured.args.includes(config.projectId)||captured.args.includes('--project='+config.projectId));
 const limit=captured.args.find(arg=>arg.startsWith('--limit='));
 assert.ok(limit&&Number(limit.slice('--limit='.length))<=1000);
});

function savedColdStart(){
 const start='2026-11-28T22:00:00.000Z',target=inspectColdStartTarget(config,serviceFixture());
 return {
  report:{schemaVersion:1,startedAt:'2026-11-28T21:59:48.000Z',finishedAt:'2026-11-28T22:00:22.000Z',target,
   completed:false,coldConfirmed:false,request:{nonce,startedAt:start,status:200,ready:true,clientElapsedMs:21000},
   restore:{automatic:true,revisionUnchanged:true,trafficUnchanged:true,minInstancesUnchanged:true,maxInstancesUnchanged:true},
   failure:'A naplólekérdezés nem sikerült.'},
  snapshot:{capturedAt:'2026-11-28T21:59:48.000Z',target:clone(target)}
 };
}
function collectionHarness({logsError=false,evidence='cold'}={}){
 const saved=savedColdStart(),input=clone(saved),filters=[],writes=[];
 return {saved,input,filters,writes,hooks:{config,report:input.report,snapshot:input.snapshot,
  now:()=>new Date('2026-11-29T03:00:00Z'),sleep:async()=>{},
  readLogs:async(_config,filter)=>{
   filters.push(filter);if(logsError)throw new Error(privateMarker);
   const logs=logFixture();if(evidence==='warm')logs.instanceRows=[];
   return filter.includes('labels.instanceId=')?logs.instanceRows:logs.requestRows;
  },
  writeReport:async(report,snapshot)=>{writes.push({report:clone(report),snapshot:clone(snapshot)});},
  describeService:async()=>assert.fail('collection must not describe or mutate the current service'),
  updateScaling:async()=>assert.fail('collection must not update scaling'),
  fetchResponse:async()=>assert.fail('collection must not send another HTTP probe')
 }};
}

test('saved cold-start collection recovers original measured logs hours later without a second HTTP request or restart',async()=>{
 const h=collectionHarness(),report=await collectSavedColdStart(h.hooks);
 assert.equal(report.completed,true);assert.equal(report.coldConfirmed,true);
 assert.equal(report.evidence.serverLatencyMs,21000);assert.equal(report.failure,undefined);
 assert.deepEqual(report.request,h.saved.report.request,'request timing and identity remain the original measurement');
 assert.deepEqual(report.restore,h.saved.report.restore,'collection does not claim a new restoration');
 assert.deepEqual(report.previousFailures,[{category:'failed'}],'prior failures retain only a safe classification');
 assert.equal(h.filters.length,2);assert.ok(h.writes.length>=1);
 for(const filter of h.filters){
  assert.ok(filter.includes(revision));assert.match(filter,/timestamp\s*>=/);assert.match(filter,/timestamp\s*<=/);
  assert.ok(filter.includes('2026-11-28T21:59:55.000Z'));
  assert.ok(filter.includes('2026-11-28T22:01:21.000Z'));
  assert.doesNotMatch(filter,/2026-11-29/,'collection uses the saved request interval, never wall-clock freshness');
 }
 assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
});

test('saved collection rejects wrong targets, changed snapshots and incomplete request identity before reading logs',async()=>{
 for(const change of [
  saved=>saved.report.schemaVersion=2,
  saved=>saved.report.target.projectId='production-project-123',
  saved=>saved.report.target.serviceName='otthonra-api-prod',
  saved=>saved.report.target.origin='https://other.example.invalid',
  saved=>saved.report.target.revisionName='other-service-revision',
  saved=>saved.snapshot.target.revisionName='otthonra-api-dev-another',
  saved=>saved.report.request.nonce='invalid probe identity',
  saved=>delete saved.report.request.startedAt,
  saved=>saved.report.request.clientElapsedMs=-1,
  saved=>saved.report.request.clientElapsedMs=60001
 ]){
  const h=collectionHarness();change(h.input);
  await assert.rejects(collectSavedColdStart(h.hooks));assert.equal(h.filters.length,0);
 }
});

test('saved collection never upgrades missing startup evidence to a successful cold proof',async()=>{
 const h=collectionHarness({evidence:'warm'}),report=await collectSavedColdStart(h.hooks);
 assert.equal(report.completed,true);assert.equal(report.coldConfirmed,false);
 assert.equal(report.evidence.coldConfirmed,false);
 assert.deepEqual(report.request,h.saved.report.request);assert.deepEqual(report.restore,h.saved.report.restore);
 assert.match(coldStartMarkdown(report),/NEM IGAZOLT/);
});

test('failed saved log collection persists recoverable measurement and safe failure without raw stderr',async()=>{
 const h=collectionHarness({logsError:true});
 await assert.rejects(collectSavedColdStart(h.hooks));
 assert.ok(h.writes.length>=1);
 const report=h.writes.at(-1).report;
 assert.deepEqual(report.request,h.saved.report.request);assert.deepEqual(report.restore,h.saved.report.restore);
 assert.equal(report.coldConfirmed,false);assert.ok(report.failure);
 assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
});

test('saved collection whitelists recovered fields and bounded failure history instead of trusting saved free text',async()=>{
 const h=collectionHarness();
 h.input.report.failure=privateMarker;h.input.report.failureCategory='permission';
 h.input.report.privateValue=privateMarker;h.input.report.request.privateValue=privateMarker;
 h.input.report.target.privateValue=privateMarker;h.input.report.restore.privateValue=privateMarker;
 h.input.snapshot.privateValue=privateMarker;h.input.snapshot.target.privateValue=privateMarker;
 h.input.report.previousFailures=Array.from({length:200},()=>({category:'permission',message:privateMarker}));
 const report=await collectSavedColdStart(h.hooks);
 assert.equal(report.coldConfirmed,true);assert.equal(report.failure,undefined);
 assert.ok(report.previousFailures.length>0&&report.previousFailures.length<=32,'failure history stays bounded');
 for(const previous of report.previousFailures)assert.deepEqual(Object.keys(previous),['category']);
 assert.ok(report.previousFailures.some(previous=>previous.category==='permission'));
 assert.equal(report.request.privateValue,undefined);assert.equal(report.target.privateValue,undefined);
 assert.equal(report.restore.privateValue,undefined);assert.equal(report.privateValue,undefined);
 assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
});

test('Cloud Logging refuses an unbounded filter before invoking Google CLI',async()=>{
 let calls=0;
 for(const filter of [
  'resource.type="cloud_run_revision"',
  'resource.type="cloud_run_revision" AND timestamp>="2026-11-28T22:00:00.000Z"',
  'resource.type="cloud_run_revision" AND timestamp<="2026-11-28T22:01:00.000Z"'
 ])await assert.rejects(readColdStartLogs(config,filter,{execute:async()=>{calls++;return {stdout:'[]'};}}));
 assert.equal(calls,0);
});

test('a pending automatic-scaling generation is reconciled before the single measured HTTP request',async()=>{
 const h=harness(),update=h.hooks.updateScaling,describe=h.hooks.describeService,request=h.hooks.fetchResponse;
 let pending=false,reads=0;
 h.hooks.updateScaling=async(...args)=>{
  await update(...args);
  if(args[1]==='auto'){
   pending=true;h.state.status.observedGeneration=h.state.metadata.generation-1;
   h.state.status.conditions=[{type:'Ready',status:'Unknown',message:privateMarker}];
  }
 };
 h.hooks.describeService=async(...args)=>{
  if(pending){reads++;if(reads===3){h.state.status.observedGeneration=h.state.metadata.generation;h.state.status.conditions=[{type:'Ready',status:'True'}];pending=false;}}
  return describe(...args);
 };
 h.hooks.fetchResponse=async(...args)=>{
  assert.ok(reads>=3,'generation must be observed after queued control-plane reconciliation');
  assert.equal(h.state.status.observedGeneration,h.state.metadata.generation);
  assert.equal(h.state.status.conditions[0].status,'True');
  return request(...args);
 };
 const report=await runColdStart(h.hooks);
 assert.equal(h.fetches,1);assert.equal(report.coldConfirmed,true);assert.equal(report.restore.controlPlaneReady,true);
 assert.deepEqual(h.updates,['0','auto']);assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
});

test('changed minimum or maximum instance limits after auto restoration prevent the measured request',async()=>{
 for(const {scope,key,value,field,original} of [
  {scope:'service',key:'run.googleapis.com/maxScale',value:'3',field:'serviceMaxInstances',original:'2'},
  {scope:'revision',key:'autoscaling.knative.dev/maxScale',value:'3',field:'revisionMaxInstances',original:'2'},
  {scope:'service',key:'run.googleapis.com/minScale',value:'1',field:'serviceMinInstances',original:'0'},
  {scope:'revision',key:'autoscaling.knative.dev/minScale',value:'1',field:'revisionMinInstances',original:'0'}
 ]){
  const h=harness(),update=h.hooks.updateScaling;
  h.hooks.updateScaling=async(...args)=>{
   await update(...args);
   if(args[1]==='auto'){
    const annotations=scope==='service'?h.state.metadata.annotations:h.state.spec.template.metadata.annotations;
    annotations[key]=value;
   }
  };
  await assert.rejects(runColdStart(h.hooks));
  assert.equal(h.fetches,0,'never send a request with changed scaling limits');
  assert.equal(h.state.metadata.annotations['run.googleapis.com/scalingMode'],'automatic');
  const final=h.writes.at(-1).report;
  assert.ok(final.failure);assert.equal(final.restore.before[field],original);assert.equal(final.restore.after[field],value);
  assert.equal(final.restore[key.includes('minScale')?'minInstancesUnchanged':'maxInstancesUnchanged'],false);
  assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
 }
});

test('automatic mode alone never passes a missing, stale or failed readiness condition',async()=>{
 for(const mode of ['missing','stale','failed']){
  const h=harness(),update=h.hooks.updateScaling;
  h.hooks.updateScaling=async(...args)=>{
   await update(...args);
   if(args[1]==='auto'){
    if(mode==='missing')delete h.state.status.conditions;
    else if(mode==='stale'){h.state.status.observedGeneration=h.state.metadata.generation-1;h.state.status.conditions=[{type:'Ready',status:'Unknown'}];}
    else h.state.status.conditions=[{type:'Ready',status:'False',message:privateMarker}];
   }
  };
  await assert.rejects(runColdStart(h.hooks));assert.equal(h.fetches,0);
  assert.equal(h.state.metadata.annotations['run.googleapis.com/scalingMode'],'automatic');
  assert.equal(h.writes.at(-1).report.restore.controlPlaneReady,false);
  assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
 }
});

test('safe control-plane inspection reports actual limits and readiness without private configuration',()=>{
 const source=serviceFixture();source.metadata.annotations['run.googleapis.com/maxScale']='4';
 source.status.conditions[0].message=privateMarker;source.status.privateValue=privateMarker;
 const state=inspectColdStartMetadata(config,source);
 assert.equal(state.serviceMaxInstances,'4');assert.equal(state.revisionMaxInstances,'2');
 assert.equal(state.serviceMinInstances,'0');assert.equal(state.revisionMinInstances,'0');
 assert.equal(state.generation,'1');assert.equal(state.observedGeneration,'1');assert.equal(state.readyStatus,'True');assert.equal(state.reconciled,true);
 assert.doesNotMatch(JSON.stringify(state),new RegExp(privateMarker));
 const pending=clone(source);pending.metadata.generation=2;pending.status.conditions[0].status='Unknown';
 const pendingState=inspectColdStartMetadata(config,pending);assert.equal(pendingState.reconciled,false);assert.equal(pendingState.readyStatus,'Unknown');
 delete pending.status.conditions;assert.equal(inspectColdStartMetadata(config,pending).readyStatus,'Missing');
});

test('saved collection retains safe original scaling snapshots without claiming to recheck current readiness',async()=>{
 const h=collectionHarness(),before=inspectColdStartMetadata(config,serviceFixture());
 const changed=serviceFixture();changed.metadata.annotations['run.googleapis.com/maxScale']='3';
 const after=inspectColdStartMetadata(config,changed);
 h.input.report.restore={...h.input.report.restore,maxInstancesUnchanged:false,controlPlaneReady:true,before,after};
 h.input.report.restore.before.privateValue=privateMarker;h.input.report.restore.after.privateValue=privateMarker;
 const report=await collectSavedColdStart(h.hooks),written=h.writes.at(-1);
 assert.equal(report.restore.maxInstancesUnchanged,false);assert.equal(report.restore.controlPlaneReady,true);
 assert.equal(report.restore.before.serviceMaxInstances,'2');assert.equal(report.restore.after.serviceMaxInstances,'3');
 assert.equal(report.restore.before.limitsValid,true);assert.equal(report.restore.after.limitsValid,true);
 assert.equal(report.target.revisionMaxInstances,'2');assert.equal(written.snapshot.target.revisionMaxInstances,'2');
 assert.equal(report.target.trafficSignature,h.saved.report.target.trafficSignature);
 assert.equal(written.snapshot.target.trafficSignature,h.saved.snapshot.target.trafficSignature);
 assert.equal(report.collection.readOnly,true);assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
});

test('a newly created revision cannot hide behind the old ready revision during automatic restoration',async()=>{
 const h=harness(),update=h.hooks.updateScaling;
 h.hooks.updateScaling=async(...args)=>{
  await update(...args);
  if(args[1]==='auto')h.state.status.latestCreatedRevisionName='otthonra-api-dev-concurrent-new-revision';
 };
 await assert.rejects(runColdStart(h.hooks));
 assert.equal(h.fetches,0,'do not measure while a different revision is being created');
 assert.equal(h.state.status.latestReadyRevisionName,revision);
 assert.equal(h.state.metadata.annotations['run.googleapis.com/scalingMode'],'automatic');
 assert.equal(h.writes.at(-1).report.restore.revisionUnchanged,false);
});

test('equivalent numeric and string instance limits are stable across Google metadata normalization',async()=>{
 const h=harness(),update=h.hooks.updateScaling;
 h.state.metadata.annotations['run.googleapis.com/maxScale']=2;
 h.state.spec.template.metadata.annotations['autoscaling.knative.dev/maxScale']=2;
 h.hooks.updateScaling=async(...args)=>{
  await update(...args);
  if(args[1]==='auto'){
   h.state.metadata.annotations['run.googleapis.com/maxScale']='2';
   h.state.spec.template.metadata.annotations['autoscaling.knative.dev/maxScale']='2';
  }
 };
 const report=await runColdStart(h.hooks);
 assert.equal(h.fetches,1);assert.equal(report.coldConfirmed,true);
 assert.equal(report.restore.maxInstancesUnchanged,true);
 assert.equal(report.restore.before.serviceMaxInstances,'2');assert.equal(report.restore.after.serviceMaxInstances,'2');
 assert.equal(report.restore.before.revisionMaxInstances,'2');assert.equal(report.restore.after.revisionMaxInstances,'2');
 assert.deepEqual(h.updates,['0','auto']);
});

const scalingServiceUrl=`https://run.googleapis.com/v2/projects/${config.projectId}/locations/${config.region}/services/${config.serviceName}`;
const operationName=project=>`projects/${project}/locations/${config.region}/operations/scaling-test_123`;
const restoreScalingLimits=()=>Object.freeze({serviceMinInstances:'0',serviceMaxInstances:'2'});
const operationReply=body=>new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});
function scalingCredentials(calls){return async(file,args,options)=>{
 calls.push({file,args,options});return {stdout:`ya29.${privateMarker}\n`};
};}

test('REST scaling restores captured automatic limits and preserves all unrelated configuration',async()=>{
 for(const value of ['0','auto']){
  const auth=[],requests=[];
  const result=await updateColdStartScaling(config,value,{restoreLimits:restoreScalingLimits(),execute:scalingCredentials(auth),sleep:async()=>{},fetch:async(url,options)=>{
   requests.push({url:String(url),options});return operationReply({name:operationName(config.projectId),done:true,response:{privateValue:privateMarker}});
  }});
  assert.equal(auth.length,1);assert.equal(auth[0].file,'gcloud');assert.deepEqual(auth[0].args.slice(0,2),['auth','print-access-token']);
  assert.ok(auth[0].options.timeout>0&&auth[0].options.timeout<=15000);
  assert.equal(requests.length,1);const {url,options}=requests[0],parsed=new URL(url);
  assert.equal(parsed.origin+parsed.pathname,scalingServiceUrl);
  assert.equal(parsed.searchParams.get('updateMask'),value==='0'?'scaling.scalingMode,scaling.manualInstanceCount':'scaling.scalingMode,scaling.manualInstanceCount,scaling.minInstanceCount,scaling.maxInstanceCount');
  assert.deepEqual([...parsed.searchParams.keys()],['updateMask']);
  assert.equal(options.method,'PATCH');assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(new Headers(options.headers).get('Authorization'),`Bearer ya29.${privateMarker}`);
  assert.deepEqual(JSON.parse(options.body),{scaling:value==='0'?{scalingMode:'MANUAL',manualInstanceCount:0}:{scalingMode:'AUTOMATIC',manualInstanceCount:null,minInstanceCount:0,maxInstanceCount:2}});
  assert.doesNotMatch(options.body,/traffic|template|launchStage/);
  if(value==='0')assert.doesNotMatch(options.body,/minInstance|maxInstance/);
  assert.doesNotMatch(JSON.stringify(result??null),new RegExp(privateMarker));
 }
 let calls=0;
 for(const value of ['1','manual','',null,0])await assert.rejects(updateColdStartScaling(config,value,{restoreLimits:restoreScalingLimits(),execute:async()=>{calls++;assert.fail('invalid mode cannot request credentials');},fetch:async()=>{calls++;assert.fail('invalid mode cannot patch service');}}));
 assert.equal(calls,0);
});

test('REST scaling waits for the exact owned operation with project ID or number without additional authentication',async()=>{
 for(const project of [config.projectId,config.projectNumber]){
  const auth=[],requests=[],waits=[],name=operationName(project);
  await updateColdStartScaling(config,'auto',{restoreLimits:restoreScalingLimits(),execute:scalingCredentials(auth),sleep:async milliseconds=>{waits.push(milliseconds);},fetch:async(url,options)=>{
   requests.push({url:String(url),options});return operationReply({name,done:requests.length===3});
  }});
  assert.equal(auth.length,1);assert.equal(requests.length,3);
  assert.equal(requests[0].options.method,'PATCH');
  for(const request of requests.slice(1)){
   assert.equal(request.url,'https://run.googleapis.com/v2/'+name);assert.equal(request.options.method,'GET');
   assert.equal(request.options.redirect,'error');assert.ok(request.options.signal instanceof AbortSignal);
   assert.equal(new Headers(request.options.headers).get('Authorization'),`Bearer ya29.${privateMarker}`);
  }
  assert.ok(waits.length>0&&waits.every(milliseconds=>milliseconds>0&&milliseconds<=5000));
 }
});

test('REST scaling rejects foreign operations, HTTP failures, operation failures and transport redirects without secret output',async()=>{
 for(const scenario of ['foreign-project','foreign-region','foreign-url','operation-error','http-error','redirect-error','changed-operation']){
  const auth=[],requests=[];
  await assert.rejects(updateColdStartScaling(config,'0',{execute:scalingCredentials(auth),sleep:async()=>{},fetch:async(url,options)=>{
   requests.push({url:String(url),options});
   if(scenario==='http-error')return new Response(JSON.stringify({error:{code:403,message:privateMarker}}),{status:403});
   if(scenario==='redirect-error')throw new Error(`redirect rejected ${privateMarker}`);
   const name=scenario==='foreign-project'?operationName('other-project-123'):scenario==='foreign-region'?operationName(config.projectId).replace('europe-west1','us-central1'):
    scenario==='foreign-url'?'https://other.example.invalid/'+operationName(config.projectId):scenario==='changed-operation'&&requests.length>1?operationName(config.projectId)+'-changed':operationName(config.projectId);
   return operationReply({name,done:scenario!=='changed-operation'||requests.length>1,...(scenario==='operation-error'?{error:{code:7,message:privateMarker}}:{})});
  }}),error=>{
   assert.ok(error instanceof Error);assert.doesNotMatch(error.message,new RegExp(privateMarker));assert.doesNotMatch(JSON.stringify(error),new RegExp(privateMarker));return true;
  });
  assert.equal(auth.length,1);
  assert.ok(requests.length<=2);
  assert.ok(requests.every(request=>request.url.startsWith('https://run.googleapis.com/v2/projects/'+config.projectId+'/')||request.url.startsWith('https://run.googleapis.com/v2/projects/'+config.projectNumber+'/')));
  if(['foreign-project','foreign-region','foreign-url'].includes(scenario))assert.equal(requests.length,1,'never poll an unowned operation');
 }
});

test('REST scaling bounds pending operations and never returns raw Google errors or credentials',async()=>{
 const auth=[],requests=[];let elapsed=0;
 await assert.rejects(updateColdStartScaling(config,'auto',{restoreLimits:restoreScalingLimits(),execute:scalingCredentials(auth),monotonic:()=>elapsed,sleep:async milliseconds=>{elapsed+=milliseconds;},fetch:async(url,options)=>{
  requests.push({url:String(url),options});elapsed+=1000;return operationReply({name:operationName(config.projectId),done:false});
 }}),error=>{assert.doesNotMatch(error.message,new RegExp(privateMarker));return true;});
 assert.equal(auth.length,1);assert.ok(requests.length>1&&requests.length<=61);assert.ok(elapsed<=65000);
 assert.ok(requests.every(request=>request.options.signal instanceof AbortSignal&&request.options.redirect==='error'));
 const stdoutFailure={code:1,stdout:privateMarker,stderr:privateMarker,message:privateMarker};
 let fetches=0;
 await assert.rejects(updateColdStartScaling(config,'0',{execute:async()=>{throw stdoutFailure;},fetch:async()=>{fetches++;assert.fail('missing credentials cannot patch service');}}),error=>{
  assert.doesNotMatch(error.message,new RegExp(privateMarker));assert.doesNotMatch(JSON.stringify(error),new RegExp(privateMarker));return true;
 });
 assert.equal(fetches,0);
});

test('manual-mode server defaults are corrected by restoring the original captured caps before exactly one probe',async()=>{
 const h=harness(),baseUpdate=h.hooks.updateScaling,patches=[],auth=[];
 h.hooks.updateScaling=async(input,value,options)=>{
  assert.equal(Object.isFrozen(options?.restoreLimits),true,'capture immutable original limits before any mutation');
  assert.deepEqual(options.restoreLimits,{serviceMinInstances:'0',serviceMaxInstances:'2'});
  await updateColdStartScaling(input,value,{...options,execute:scalingCredentials(auth),sleep:async()=>{},fetch:async(url,request)=>{
   const scaling=JSON.parse(request.body).scaling;patches.push(scaling);
   if(scaling.scalingMode==='MANUAL')h.state.metadata.annotations['run.googleapis.com/maxScale']='10';
   else{
    assert.equal(h.state.metadata.annotations['run.googleapis.com/maxScale'],'10');
    h.state.metadata.annotations['run.googleapis.com/minScale']=String(scaling.minInstanceCount);
    h.state.metadata.annotations['run.googleapis.com/maxScale']=String(scaling.maxInstanceCount);
   }
   return operationReply({name:operationName(config.projectId),done:true});
  }});
  await baseUpdate(input,value,options);
 };
 const report=await runColdStart(h.hooks);
 assert.equal(h.fetches,1);assert.equal(report.coldConfirmed,true);assert.equal(report.restore.maxInstancesUnchanged,true);
 assert.deepEqual(patches,[{scalingMode:'MANUAL',manualInstanceCount:0},{scalingMode:'AUTOMATIC',manualInstanceCount:null,minInstanceCount:0,maxInstanceCount:2}]);
 assert.equal(report.restore.before.serviceMaxInstances,'2');assert.equal(report.transitionZero.serviceMaxInstances,'10');assert.equal(report.restore.after.serviceMaxInstances,'2');
 assert.equal(h.state.spec.template.metadata.annotations['autoscaling.knative.dev/maxScale'],'2');
 assert.deepEqual(h.updates,['0','auto']);assert.equal(auth.length,2);
 assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
});

test('an uncertain manual-zero response still restores the captured original caps instead of the changed server default',async()=>{
 const h=harness(),baseUpdate=h.hooks.updateScaling,patches=[],auth=[];
 h.hooks.updateScaling=async(input,value,options)=>{
  assert.equal(Object.isFrozen(options?.restoreLimits),true);
  assert.equal(options.restoreLimits.serviceMaxInstances,'2');
  await updateColdStartScaling(input,value,{...options,execute:scalingCredentials(auth),sleep:async()=>{},fetch:async(url,request)=>{
   const scaling=JSON.parse(request.body).scaling;patches.push(scaling);
   if(scaling.scalingMode==='MANUAL'){
    await baseUpdate(input,value,options);h.state.metadata.annotations['run.googleapis.com/maxScale']='10';
    throw new Error(privateMarker);
   }
   h.state.metadata.annotations['run.googleapis.com/minScale']=String(scaling.minInstanceCount);
   h.state.metadata.annotations['run.googleapis.com/maxScale']=String(scaling.maxInstanceCount);
   await baseUpdate(input,value,options);
   return operationReply({name:operationName(config.projectId),done:true});
  }});
 };
 await assert.rejects(runColdStart(h.hooks));
 assert.equal(h.fetches,0);assert.deepEqual(h.updates,['0','auto']);
 assert.deepEqual(patches[1],{scalingMode:'AUTOMATIC',manualInstanceCount:null,minInstanceCount:0,maxInstanceCount:2});
 const report=h.writes.at(-1).report;
 assert.equal(report.restore.automatic,true);assert.equal(report.restore.maxInstancesUnchanged,true);
 assert.equal(report.restore.before.serviceMaxInstances,'2');assert.equal(report.restore.after.serviceMaxInstances,'2');
 assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
});

test('missing or invalid captured automatic limits fail before requesting credentials or making a REST call',async()=>{
 let calls=0;
 for(const restoreLimits of [undefined,{}, {serviceMinInstances:'0'},{serviceMaxInstances:'2'}, {serviceMinInstances:'0',serviceMaxInstances:null},
  {serviceMinInstances:'0',serviceMaxInstances:0},{serviceMinInstances:'0',serviceMaxInstances:'-1'},
  {serviceMinInstances:'0',serviceMaxInstances:2147483648},{serviceMinInstances:'0',serviceMaxInstances:1.5},
  {serviceMinInstances:'0',serviceMaxInstances:privateMarker},{serviceMinInstances:privateMarker,serviceMaxInstances:'2'},
  {serviceMinInstances:'1',serviceMaxInstances:'2'}]){
  await assert.rejects(updateColdStartScaling(config,'auto',{restoreLimits,execute:async()=>{calls++;assert.fail('invalid captured limits cannot request credentials');},fetch:async()=>{calls++;assert.fail('invalid captured limits cannot mutate the cloud');}}),error=>{assert.doesNotMatch(error.message,new RegExp(privateMarker));return true;});
 }
 assert.equal(calls,0);
});

test('a missing explicit original service maximum prevents the whole probe before logs, mutation or HTTP',async()=>{
 for(const value of [undefined,null,'0','-1',privateMarker]){
  const h=harness();
  if(value===undefined)delete h.state.metadata.annotations['run.googleapis.com/maxScale'];
  else h.state.metadata.annotations['run.googleapis.com/maxScale']=value;
  await assert.rejects(runColdStart(h.hooks));
  assert.deepEqual(h.updates,[]);assert.equal(h.fetches,0);assert.equal(h.filters.length,0);
  assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
 }
});

test('code fingerprints and post-zero metadata survive read-only collection through a safe optional whitelist',async()=>{
 const h=collectionHarness(),runner=await coldStartRunnerInfo(),zero=serviceFixture();
 assert.match(runner.scriptSha256,/^[a-f0-9]{64}$/);
 assert.equal(runner.runnerVersion,'20261129-forced-startup-proof-v3');
 assert.equal(runner.scalingTransport,'cloud-run-v2-rest-explicit-restore-limits');
 zero.metadata.annotations['run.googleapis.com/scalingMode']='manual';zero.metadata.annotations['run.googleapis.com/manualInstanceCount']='0';
 zero.metadata.annotations['run.googleapis.com/maxScale']='10';
 h.input.report.runner={...runner,privateValue:privateMarker};h.input.snapshot.runner={...runner,privateValue:privateMarker};
 h.input.report.transitionZero={...inspectColdStartMetadata(config,zero),privateValue:privateMarker};
 const report=await collectSavedColdStart(h.hooks),written=h.writes.at(-1);
 assert.deepEqual(report.runner,runner);assert.deepEqual(written.snapshot.runner,runner);
 assert.equal(report.transitionZero.serviceMaxInstances,'10');assert.equal(report.transitionZero.scalingMode,'manual');
 assert.equal(report.collection.readOnly,true);assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
 const originalRunner=await coldStartRunnerInfo();assert.deepEqual(originalRunner,runner,'callers cannot alter the runner identity');
});

test('a server-normalized mode switch permits only one explicit bounds-only repair and never accepts an ignored repair',async()=>{
 for(const ignored of [false,true]){
  const h=harness(),baseUpdate=h.hooks.updateScaling,patches=[],auth=[];
  h.hooks.updateScaling=async(input,value,options)=>{
   assert.equal(options.restoreLimits.serviceMaxInstances,'2');
   await updateColdStartScaling(input,value,{...options,execute:scalingCredentials(auth),sleep:async()=>{},fetch:async(url,request)=>{
    const scaling=JSON.parse(request.body).scaling,mask=new URL(url).searchParams.get('updateMask');patches.push({scaling,mask});
    if(scaling.scalingMode!==undefined)h.state.metadata.annotations['run.googleapis.com/maxScale']='10';
    else{
     assert.deepEqual(scaling,{minInstanceCount:0,maxInstanceCount:2});
     assert.equal(mask,'scaling.minInstanceCount,scaling.maxInstanceCount');
     if(!ignored){h.state.metadata.annotations['run.googleapis.com/minScale']='0';h.state.metadata.annotations['run.googleapis.com/maxScale']='2';}
    }
    return operationReply({name:operationName(config.projectId),done:true});
   }});
   await baseUpdate(input,value,options);
  };
  let report;
  if(ignored){await assert.rejects(runColdStart(h.hooks));report=h.writes.at(-1).report;}
  else report=await runColdStart(h.hooks);
  assert.equal(patches.filter(patch=>patch.scaling.scalingMode===undefined).length,1,'the corrective bounds-only mutation is never repeated in cleanup');
  assert.equal(h.fetches,ignored?0:1);assert.equal(report.restore.maxInstancesUnchanged,!ignored);
  assert.equal(report.restore.limitsRepairAttempted,true);assert.equal(report.restore.afterModeSwitch.serviceMaxInstances,'10');
  assert.equal(report.restore.after.serviceMaxInstances,ignored?'10':'2');
  assert.equal(report.restore.automatic,true);assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
 }
 let calls=0;
 await assert.rejects(updateColdStartScaling(config,'0',{restoreLimits:restoreScalingLimits(),limitsOnly:true,execute:async()=>{calls++;assert.fail('bounds-only repair cannot select manual mode');},fetch:async()=>{calls++;assert.fail('invalid repair cannot mutate the cloud');}}));
 assert.equal(calls,0);
});

test('a denied bounds-only correction is attempted once and preserves truthful failed restoration evidence',async()=>{
 const h=harness(),baseUpdate=h.hooks.updateScaling,patches=[],auth=[];
 h.hooks.updateScaling=async(input,value,options)=>{
  await updateColdStartScaling(input,value,{...options,execute:scalingCredentials(auth),sleep:async()=>{},fetch:async(url,request)=>{
   const scaling=JSON.parse(request.body).scaling;patches.push(scaling);
   if(scaling.scalingMode===undefined)return new Response(JSON.stringify({error:{code:403,message:privateMarker}}),{status:403});
   h.state.metadata.annotations['run.googleapis.com/maxScale']='10';
   return operationReply({name:operationName(config.projectId),done:true});
  }});
  await baseUpdate(input,value,options);
 };
 await assert.rejects(runColdStart(h.hooks));
 assert.equal(patches.filter(scaling=>scaling.scalingMode===undefined).length,1,'permission failure cannot retry the corrective mutation in cleanup');
 assert.equal(h.fetches,0);assert.deepEqual(h.updates,['0','auto']);
 const report=h.writes.at(-1).report;
 assert.ok(report.failure);assert.ok(report.restore.failure);
 assert.equal(report.restore.automatic,true);assert.equal(report.restore.maxInstancesUnchanged,false);
 assert.equal(report.restore.before.serviceMaxInstances,'2');assert.equal(report.restore.after.serviceMaxInstances,'10');
 assert.equal(report.restore.limitsRepairAttempted,true);
 assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
});

test('the measured cold GET captures a bounded public HTTP 500 reply with only selected safe headers',async()=>{
 const controller=new AbortController(),url=`${origin}/api/health?otthonra_cold_probe=${nonce}`,trace='d'.repeat(32)+'/123;o=1';
 let calls=0;
 const result=await fetchColdStartResponse(url,{signal:controller.signal,fetch:async(actual,options)=>{
  calls++;assert.equal(actual,url);assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');
  assert.equal(options.signal,controller.signal);assert.equal(new Headers(options.headers).get('Authorization'),null);
  return new Response('Public upstream unavailable',{status:500,headers:{Server:'Google Frontend','Content-Type':'text/plain','X-Cloud-Trace-Context':trace,Authorization:privateMarker,'Set-Cookie':privateMarker,'X-Unrelated':privateMarker}});
 }});
 assert.equal(calls,1);assert.equal(result.status,500);assert.deepEqual(result.health,{status:null,deployment:null});
 assert.equal(result.responseInfo.status,500);assert.equal(result.responseInfo.bodyPreview,'Public upstream unavailable');
 assert.equal(result.responseInfo.bodyBytes,Buffer.byteLength('Public upstream unavailable'));
 assert.deepEqual(result.responseInfo.headers,{server:'Google Frontend',contentType:'text/plain',cloudTrace:trace});
 assert.doesNotMatch(JSON.stringify(result),new RegExp(privateMarker));
});

test('cold response health parsing uses the full bounded body while the UTF-8 preview stays within 2 KiB',async()=>{
 const body=JSON.stringify({padding1:'á'.repeat(3000),status:'ready',deployment:'test'});
 const result=await fetchColdStartResponse(`${origin}/api/health`,{fetch:async()=>new Response(body,{status:200,headers:{'Content-Type':'application/json'}})});
 assert.deepEqual(result.health,{status:'ready',deployment:'test'});assert.equal(result.responseInfo.bodyBytes,Buffer.byteLength(body));
 assert.ok(Buffer.byteLength(result.responseInfo.bodyPreview)<=2048);assert.ok(!result.responseInfo.bodyPreview.includes('\uFFFD'));
 assert.ok(result.responseInfo.bodyPreview.length<body.length);
 for(const declared of [false,true]){
  let calls=0;
  await assert.rejects(fetchColdStartResponse(`${origin}/api/health`,{fetch:async()=>{
   calls++;return new Response('x'.repeat(65537),{status:500,headers:declared?{'Content-Length':'65537'}:{}});
  }}));
  assert.equal(calls,1,'body overflow never retries the measured HTTP operation');
 }
});

test('a measured redirect or transport failure is propagated once without extra GETs or raw response logging',async()=>{
 let calls=0;
 const failure=new TypeError(privateMarker);
 await assert.rejects(fetchColdStartResponse(`${origin}/api/health`,{fetch:async(url,options)=>{
  calls++;assert.equal(options.redirect,'error');throw failure;
 }}));
 assert.equal(calls,1);
 const h=harness(),base=h.hooks.fetchResponse;
 h.hooks.fetchResponse=async(...args)=>{
  const response=await base(...args);response.responseInfo={status:200,headers:{server:'Google Frontend',contentType:'application/json'},bodyBytes:Buffer.byteLength('{"status":"ready","deployment":"test"}'),bodyPreview:'{"status":"ready","deployment":"test"}'};
  return response;
 };
 const report=await runColdStart(h.hooks);
 assert.equal(h.fetches,1);assert.equal(report.request.status,200);assert.equal(report.request.httpResponse.status,200);
 assert.equal(report.request.httpResponse.headers.server,'Google Frontend');
});

test('read-only collection retains an optional bounded HTTP reply and strips unknown headers and fields',async()=>{
 const h=collectionHarness(),trace='e'.repeat(32)+'/234;o=1';
 h.input.report.request.status=500;h.input.report.request.ready=false;
 h.input.report.request.httpResponse={status:500,headers:{server:'Google Frontend',contentType:'text/html',cloudTrace:trace,Authorization:privateMarker,'set-cookie':privateMarker},bodyBytes:100,bodyPreview:'Public upstream error',privateValue:privateMarker};
 const report=await collectSavedColdStart(h.hooks);
 assert.equal(report.request.status,500);assert.equal(report.request.ready,false);
 assert.deepEqual(report.request.httpResponse,{status:500,headers:{server:'Google Frontend',contentType:'text/html',cloudTrace:trace},bodyBytes:100,bodyPreview:'Public upstream error'});
 assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
 const large=collectionHarness();large.input.report.request.httpResponse={status:500,headers:{server:'Google Frontend'},bodyBytes:64000,bodyPreview:'😀'.repeat(2000)};
 const limited=await collectSavedColdStart(large.hooks);
 assert.ok(Buffer.byteLength(limited.request.httpResponse?.bodyPreview??'')<=2048);
 const old=collectionHarness(),oldReport=await collectSavedColdStart(old.hooks);
 assert.equal(oldReport.request.httpResponse,undefined,'old measurements do not gain an invented HTTP response');
});

test('a fresh instance started during automatic restoration has a separate anchored proof, not a full request-cold proof',()=>{
 const target=inspectColdStartTarget(config,serviceFixture()),logs=forcedStartupFixture();
 const evidence=analyzeColdStartEvidence({target,nonce,...logs});
 assert.equal(evidence.coldConfirmed,false,'the client request did not cover the beginning of this startup');
 assert.equal(evidence.forcedFreshStartupConfirmed,true);
 assert.equal(evidence.startupProof.kind,'forced-fresh-start');
 assert.equal(evidence.startupProof.activationStartedAt,logs.measurement.activation.startedAt);
 assert.equal(evidence.startupProof.instanceStartedAt,logs.instanceRows[0].timestamp);
 assert.equal(evidence.startupProof.apiReadyAt,logs.instanceRows.at(-1).timestamp);
 assert.equal(evidence.startupProof.totalStartupMs,7400);
 assert.equal(evidence.startupProof.requestWaitMs,4703.2);
 assert.equal(evidence.startupProof.requestCoversStartup,false);
 assert.equal(evidence.serverLatencyMs,55.022247,'Cloud request latency is separate from both client wait and whole startup');
 assert.doesNotMatch(JSON.stringify(evidence),new RegExp(privateMarker));
});

test('forced startup proof requires a bounded activation from this measurement before the new instance and client request',()=>{
 const target=inspectColdStartTarget(config,serviceFixture());
 for(const [name,change] of [
  ['missing activation',logs=>delete logs.measurement.activation],
  ['missing activation source',logs=>delete logs.measurement.activation.source],
  ['forged activation source',logs=>logs.measurement.activation.source=privateMarker],
  ['invalid activation timestamp',logs=>logs.measurement.activation.startedAt=privateMarker],
  ['activation before measurement',logs=>logs.measurement.activation.startedAt='2026-11-28T21:59:39.000Z'],
  ['activation after request',logs=>logs.measurement.activation.startedAt='2026-11-28T22:00:00.500Z'],
  ['instance predates activation',logs=>logs.measurement.activation.startedAt='2026-11-28T21:59:57.500Z'],
  ['missing measurement start',logs=>delete logs.measurement.startedAt],
  ['missing client interval',logs=>delete logs.measurement.request.startedAt],
  ['negative client elapsed',logs=>logs.measurement.request.clientElapsedMs=-1],
  ['unbounded client elapsed',logs=>logs.measurement.request.clientElapsedMs=60001],
  ['unready result',logs=>logs.measurement.request.ready=false],
  ['failed HTTP result',logs=>logs.measurement.request.status=500]
 ]){
  const logs=forcedStartupFixture();change(logs);
  const evidence=analyzeColdStartEvidence({target,nonce,...logs});
  assert.equal(evidence.coldConfirmed,false,name);assert.equal(evidence.forcedFreshStartupConfirmed,false,name);
  assert.equal(evidence.startupProof.kind,'unproven',name);
  assert.doesNotMatch(JSON.stringify(evidence),new RegExp(privateMarker),name);
 }
});

test('warm, old, unrelated or incomplete lifecycle records cannot prove forced fresh startup',()=>{
 const target=inspectColdStartTarget(config,serviceFixture());
 for(const [name,change] of [
  ['warm instance',logs=>logs.instanceRows=[]],
  ['old instance start',logs=>logs.instanceRows[0].timestamp='2026-11-28T21:59:30.000Z'],
  ['different instance',logs=>{for(const row of logs.instanceRows)row.labels.instanceId='d'.repeat(64);}],
  ['different revision',logs=>{for(const row of logs.instanceRows)row.resource.labels.revision_name='otthonra-api-dev-other';}],
  ['wrong nonce',logs=>logs.requestRows[0].httpRequest.requestUrl=`${origin}/api/health?otthonra_cold_probe=wrong`],
  ['wrong endpoint',logs=>logs.requestRows[0].httpRequest.requestUrl=`${origin}/api/me/entities?otthonra_cold_probe=${nonce}`],
  ['unrelated request interval',logs=>logs.requestRows[0].timestamp='2026-11-28T21:59:59.000Z'],
  ['missing main',logs=>logs.instanceRows.splice(3,1)],
  ['missing host started',logs=>logs.instanceRows.splice(4,1)],
  ['missing API readiness',logs=>logs.instanceRows.pop()],
  ['missing proxy readiness',logs=>logs.instanceRows.splice(1,1)],
  ['missing proxy probe',logs=>logs.instanceRows.splice(2,1)],
  ['late API readiness',logs=>logs.instanceRows.at(-1).timestamp='2026-11-28T22:00:10.000Z'],
  ['host before main',logs=>logs.instanceRows[4].timestamp='2026-11-28T21:59:58.000Z'],
  ['startup label forged in stdout',logs=>logs.instanceRows[0].logName=`projects/${config.projectId}/logs/run.googleapis.com%2Fstdout`],
  ['duplicate request',logs=>logs.requestRows.push(clone(logs.requestRows[0]))],
  ['duplicate startup cycle',logs=>{const extra=logs.instanceRows.slice(3,5).map(clone);for(const row of extra)row.jsonPayload.runId='e'.repeat(32);logs.instanceRows.push(...extra);}],
  ['duplicate main',logs=>logs.instanceRows.push(clone(logs.instanceRows[3]))],
  ['duplicate new-instance marker',logs=>logs.instanceRows.push(clone(logs.instanceRows[0]))]
 ]){
  const logs=forcedStartupFixture();change(logs);
  const evidence=analyzeColdStartEvidence({target,nonce,...logs});
  assert.equal(evidence.coldConfirmed,false,name);assert.equal(evidence.forcedFreshStartupConfirmed,false,name);
  assert.equal(evidence.startupProof.kind,'unproven',name);
 }
});

test('the runner records activation before automatic restoration and keeps the same single measured GET and scaling operations',async()=>{
 const h=harness({evidence:'forced'}),update=h.hooks.updateScaling;let activationStartedAt;
 h.hooks.updateScaling=async(...args)=>{if(args[1]==='auto'&&!activationStartedAt)activationStartedAt=h.hooks.now().toISOString();return update(...args);};
 const report=await runColdStart(h.hooks);
 assert.deepEqual(report.activation,{startedAt:activationStartedAt,source:'before-automatic-scaling-restore'});
 assert.equal(report.completed,true);assert.equal(report.coldConfirmed,false);assert.equal(report.forcedFreshStartupConfirmed,true);
 assert.equal(report.evidence.startupProof.kind,'forced-fresh-start');
 assert.equal(report.evidence.startupProof.totalStartupMs,7400);
 assert.ok(Math.abs(report.request.clientElapsedMs-4703.2)<0.001);
 assert.ok(Math.abs(report.evidence.startupProof.requestWaitMs-4703.2)<0.001);
 assert.equal(h.fetches,1);assert.deepEqual(h.updates,['0','auto']);
 for(const field of ['automatic','revisionUnchanged','trafficUnchanged','minInstancesUnchanged','maxInstancesUnchanged','controlPlaneReady'])assert.equal(report.restore[field],true);
 assert.equal(coldStartSucceeded(report),true);
 assert.match(coldStartMarkdown(report),/IGAZOLT ÚJ PÉLDÁNYINDULÁS/);
 assert.doesNotMatch(coldStartMarkdown(report),/IGAZOLT HIDEGINDÍTÁS/,'partial request wait must not be presented as whole cold-start latency');
 assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
});

test('read-only collection preserves original valid activation and can recover its proof without new cloud mutations or GETs',async()=>{
 const h=collectionHarness(),fixture=forcedStartupFixture(),runner=await coldStartRunnerInfo();
 h.input.report.runner={...runner,privateValue:privateMarker};h.input.snapshot.runner={...runner};
 h.input.report.activation={...fixture.measurement.activation,privateValue:privateMarker};
 h.input.report.request={...h.input.report.request,...fixture.measurement.request};
 h.input.hypothetical=privateMarker;
 h.hooks.readLogs=async(_config,filter)=>{h.filters.push(filter);return filter.includes('labels.instanceId=')?fixture.instanceRows:fixture.requestRows;};
 const report=await collectSavedColdStart(h.hooks);
 assert.equal(report.coldConfirmed,false);assert.equal(report.forcedFreshStartupConfirmed,true);
 assert.deepEqual(report.activation,fixture.measurement.activation);
 assert.deepEqual(report.runner,runner,'the original runner remains the measurement origin');
 assert.equal(report.evidence.startupProof.totalStartupMs,7400);assert.equal(report.request.clientElapsedMs,4703.2);
 assert.equal(report.collection.readOnly,true);assert.equal(h.filters.length,2);
 assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker));
});

test('legacy or forged saved activation cannot inherit a fresh-start proof from the newer collector',async()=>{
 for(const [name,change] of [
  ['legacy no activation',h=>delete h.input.report.activation],
  ['legacy no runner',h=>delete h.input.report.runner],
  ['invalid runner fingerprint',h=>h.input.report.runner.scriptSha256=privateMarker],
  ['unknown activation source',h=>h.input.report.activation.source=privateMarker],
  ['activation before saved measurement',h=>h.input.report.activation.startedAt='2026-11-28T21:59:39.000Z'],
  ['activation after client request',h=>h.input.report.activation.startedAt='2026-11-28T22:00:00.500Z']
 ]){
  const h=collectionHarness(),fixture=forcedStartupFixture(),runner=await coldStartRunnerInfo();
  h.input.report.runner=clone(runner);h.input.snapshot.runner=clone(runner);
  h.input.report.activation=clone(fixture.measurement.activation);
  h.input.report.request={...h.input.report.request,...fixture.measurement.request};
  change(h);
  h.hooks.readLogs=async(_config,filter)=>{h.filters.push(filter);return filter.includes('labels.instanceId=')?fixture.instanceRows:fixture.requestRows;};
  const report=await collectSavedColdStart(h.hooks);
  assert.equal(report.coldConfirmed,false,name);assert.equal(report.forcedFreshStartupConfirmed,false,name);
  assert.equal(report.activation,undefined,name);assert.equal(report.evidence.startupProof.kind,'unproven',name);
  assert.doesNotMatch(JSON.stringify(h.writes),new RegExp(privateMarker),name);
 }
});

test('CLI success for either proof still requires a ready request and every restoration invariant',async()=>{
 const forced=await runColdStart(harness({evidence:'forced'}).hooks),cold=await runColdStart(harness().hooks);
 assert.equal(coldStartSucceeded(cold),true);assert.equal(coldStartSucceeded(forced),true);
 for(const original of [cold,forced]){
  for(const field of ['automatic','revisionUnchanged','trafficUnchanged','minInstancesUnchanged','maxInstancesUnchanged','controlPlaneReady']){
   const report=clone(original);report.restore[field]=false;assert.equal(coldStartSucceeded(report),false,field);
   delete report.restore[field];assert.equal(coldStartSucceeded(report),false,'missing '+field);
  }
  for(const change of [report=>report.completed=false,report=>report.request.ready=false,report=>report.failure='failed',report=>report.restore.failure='failed',
   report=>{report.coldConfirmed=false;report.forcedFreshStartupConfirmed=false;}]){
   const report=clone(original);change(report);assert.equal(coldStartSucceeded(report),false);
  }
 }
 const source=await readFile(new URL('../scripts/gcp/cold-start-dev.mjs',import.meta.url),'utf8');
 assert.match(source,/coldStartSucceeded\(report\)/,'the CLI uses the complete shared success predicate');
});

test('the complete startup duration retains Cloud Logging microseconds instead of truncating them to milliseconds',()=>{
 const target=inspectColdStartTarget(config,serviceFixture()),logs=forcedStartupFixture(nonce,Date.parse('2026-11-29T10:41:27.818Z'));
 logs.measurement.startedAt='2026-11-29T10:41:05.359Z';logs.measurement.activation.startedAt='2026-11-29T10:41:24.000Z';
 logs.requestRows[0].timestamp='2026-11-29T10:41:27.850442Z';
 for(const [index,timestamp] of [
  [0,'2026-11-29T10:41:25.034607Z'],[1,'2026-11-29T10:41:25.436713Z'],[2,'2026-11-29T10:41:26.158105Z'],
  [3,'2026-11-29T10:41:26.524629Z'],[4,'2026-11-29T10:41:31.350005Z'],[5,'2026-11-29T10:41:32.434437Z']
 ])logs.instanceRows[index].timestamp=timestamp;
 const evidence=analyzeColdStartEvidence({target,nonce,...logs});
 assert.equal(evidence.coldConfirmed,false);assert.equal(evidence.forcedFreshStartupConfirmed,true);
 assert.equal(evidence.startupProof.totalStartupMs,7399.83);
 assert.equal(evidence.startupProof.requestWaitMs,4703.2);assert.equal(evidence.serverLatencyMs,55.022247);
});

test('backdating the run and activation cannot widen collection or promote a long-warm process into a forced startup',async()=>{
 const h=collectionHarness(),fixture=forcedStartupFixture(),runner=await coldStartRunnerInfo();
 fixture.measurement.startedAt='2026-11-28T20:59:00.000Z';fixture.measurement.activation.startedAt='2026-11-28T21:00:00.000Z';
 for(const row of fixture.instanceRows)row.timestamp=iso(Date.parse(row.timestamp)-59*60000);
 const evidence=analyzeColdStartEvidence({target:inspectColdStartTarget(config,serviceFixture()),nonce,...fixture});
 assert.equal(evidence.coldConfirmed,false);assert.equal(evidence.forcedFreshStartupConfirmed,false);
 assert.equal(evidence.startupProof.kind,'unproven');
 h.input.report.startedAt=fixture.measurement.startedAt;h.input.snapshot.capturedAt=fixture.measurement.startedAt;
 h.input.report.runner=clone(runner);h.input.snapshot.runner=clone(runner);
 h.input.report.activation=clone(fixture.measurement.activation);
 h.input.report.request={...h.input.report.request,...fixture.measurement.request};
 h.hooks.readLogs=async(_config,filter)=>{h.filters.push(filter);return filter.includes('labels.instanceId=')?fixture.instanceRows:fixture.requestRows;};
 const report=await collectSavedColdStart(h.hooks);
 assert.equal(report.activation,undefined);assert.equal(report.coldConfirmed,false);assert.equal(report.forcedFreshStartupConfirmed,false);
 assert.ok(h.filters.length>=2&&h.filters.length<=32,'inconclusive collection retains the existing bounded log polling');
 for(const filter of h.filters){
  assert.ok(filter.includes('2026-11-28T21:59:55.000Z'),'a rejected activation must leave the normal five-second query lookback');
  assert.doesNotMatch(filter,/2026-11-28T2[01]:00:/,'a saved anchor cannot widen the query by an hour');
 }
});

test('a legacy v2 runner cannot acquire v3 activation provenance from its valid hash, snapshot or newer collector',async()=>{
 const h=collectionHarness(),fixture=forcedStartupFixture(),runner=await coldStartRunnerInfo();
 h.input.report.runner={...runner,runnerVersion:'20261129-cold-http-response-v2'};
 h.input.snapshot.runner=clone(runner);
 h.input.report.activation=clone(fixture.measurement.activation);
 h.input.report.request={...h.input.report.request,...fixture.measurement.request};
 h.input.report.forcedFreshStartupConfirmed=true;h.input.report.evidence={forcedFreshStartupConfirmed:true};
 h.hooks.readLogs=async(_config,filter)=>{h.filters.push(filter);return filter.includes('labels.instanceId=')?fixture.instanceRows:fixture.requestRows;};
 const report=await collectSavedColdStart(h.hooks);
 assert.equal(report.runner.runnerVersion,'20261129-cold-http-response-v2','preserve the actual measurement version');
 assert.equal(report.collection.runner.runnerVersion,'20261129-forced-startup-proof-v3');
 assert.equal(report.activation,undefined);assert.equal(report.coldConfirmed,false);assert.equal(report.forcedFreshStartupConfirmed,false);
 assert.equal(report.evidence.startupProof.kind,'unproven');
 assert.ok(h.filters.length>=2&&h.filters.length<=32,'legacy collection cannot add unbounded log polling');assert.equal(report.collection.readOnly,true);
});
