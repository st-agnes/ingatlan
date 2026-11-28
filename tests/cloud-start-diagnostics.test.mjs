import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {inspectColdStartTarget,runColdStart,analyzeColdStartEvidence,sanitizeStartupDiagnostic,sanitizeStartupSystemEvent,parseColdStartArguments,coldStartMarkdown} from '../scripts/gcp/cold-start-dev.mjs';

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
 metadata:{name:config.serviceName,namespace:config.projectNumber,labels:{app:'otthonra',environment:'dev','managed-by':'otthonra-bootstrap','cloud.googleapis.com/location':config.region},
  annotations:{'run.googleapis.com/minScale':'0'}},
 spec:{template:{metadata:{annotations:{'autoscaling.knative.dev/minScale':'0','autoscaling.knative.dev/maxScale':'2'}},
  spec:{containers:[{name:'api',env:[{name:'OTTHONRA_STARTUP_DIAGNOSTICS',value:'true'},{name:'Jwt__Key',value:privateMarker}]}]}},
  traffic:[{latestRevision:true,percent:100},{revisionName:revision,percent:0,tag:'fh-retained'}]},
 status:{url:origin,latestReadyRevisionName:revision,latestCreatedRevisionName:revision,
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

function harness({requestError=false,logsError=false,mutationError=false,evidence='cold',changeTraffic=false}={}){
 let clock=Date.parse('2026-11-28T22:00:00Z'), requestStart=clock,probeNonce,fetches=0,describes=0;
 const state=serviceFixture(),updates=[],writes=[],filters=[];
 const hooks={config,
  describeService:async()=>{describes++;return clone(state);},
  updateScaling:async(_config,value)=>{
   updates.push(value);clock+=100;
   if(value==='0'){
    state.metadata.annotations['run.googleapis.com/scalingMode']='manual';
    state.metadata.annotations['run.googleapis.com/manualInstanceCount']='0';
    if(mutationError)throw new Error('Controlled update failure');
   }else{
    state.metadata.annotations['run.googleapis.com/scalingMode']='automatic';
    delete state.metadata.annotations['run.googleapis.com/manualInstanceCount'];
   }
   if(changeTraffic&&value==='0')state.status.traffic[0].revisionName='otthonra-api-dev-unexpected';
  },
  sleep:async milliseconds=>{clock+=milliseconds;},now:()=>new Date(clock),monotonic:()=>clock,
  writeReport:async(report,snapshot)=>{writes.push({report:clone(report),snapshot:clone(snapshot)});},
  fetchResponse:async(url,options)=>{
   fetches++;assert.equal(state.metadata.annotations['run.googleapis.com/scalingMode'],'automatic');
   assert.ok(updates.includes('0')&&updates.includes('auto'),'restoration occurs before the only HTTP request');
   const parsed=new URL(url);assert.equal(parsed.origin,origin);assert.equal(parsed.pathname,'/api/health');assert.ok(options.signal);
   probeNonce=parsed.searchParams.get('otthonra_cold_probe');requestStart=clock;clock+=21000;
   if(requestError)throw new Error('Controlled request failure');
   return {status:200,health:{status:'ready',deployment:'test'}};
  },
  readLogs:async(_config,filter)=>{
   filters.push(filter);if(logsError)throw new Error('Controlled logs permission failure');
   const records=logFixture(probeNonce,requestStart);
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
 assert.deepEqual(report.restore,{automatic:true,revisionUnchanged:true,trafficUnchanged:true,minInstancesUnchanged:true,maxInstancesUnchanged:true});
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
 assert.equal(parseColdStartArguments(['--config','private-config.json','--run']).configPath,'private-config.json');
 for(const args of [[],['--run','--inspect'],['--config'],['--url','https://elsewhere.invalid']])assert.throws(()=>parseColdStartArguments(args));
 const source=await readFile(new URL('../scripts/gcp/cold-start-dev.mjs',import.meta.url),'utf8');
 assert.match(source,/redirect:'error'/);assert.match(source,/AbortSignal\.timeout\(55000\)/);
 assert.match(source,/if\(report\.failure\|\|report\.restore\.failure\|\|!report\.completed/);
 assert.doesNotMatch(source,/remove-tags|clear-tags|update-traffic|sql.*instances.*stop|set-iam-policy|secrets.*versions.*access/);
 assert.doesNotMatch(source,/console\.(?:log|error)\([^\n]*(?:service\)|config\)|snapshot\)|error\.stack)/);
});
