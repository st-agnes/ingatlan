/** Disposable, loopback-only CI baseline. Does not change the application or Google Cloud. */
import {execFile as execFileCallback} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:net';
import {cpus,totalmem} from 'node:os';
import {randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {runStreetLoad,loadReportMarkdown} from './street-load.mjs';

const execFile=promisify(execFileCallback), sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const mib=bytes=>bytes==null?'not available':`${(bytes/1048576).toFixed(1)} MiB`;

export function validateBenchmarkEnvironment(env=process.env){
 const image=env.OTTHONRA_BENCHMARK_IMAGE??'otthonra-street-benchmark:ci';
 if(image!=='otthonra-street-benchmark:ci')throw new Error('Only the dedicated local benchmark image is allowed.');
 const connection=env.ConnectionStrings__MySql??'';
 const fields=Object.fromEntries(connection.split(';').filter(Boolean).map(field=>{const at=field.indexOf('=');return [field.slice(0,at).trim().toLowerCase(),field.slice(at+1).trim()];}));
 if(fields.server!=='127.0.0.1'||fields.port!=='3306'||fields.database!=='otthonra_perf'||fields.user!=='otthonra'||!fields.password
   ||Object.keys(fields).some(key=>!['server','port','database','user','password','sslmode','allowpublickeyretrieval'].includes(key)))
  throw new Error('The benchmark requires its disposable loopback otthonra_perf database.');
 const helper=resolve(env.OTTHONRA_BENCHMARK_HELPER??'.local/street-performance-tools/Otthonra.Benchmarks.dll');
 if(!helper.endsWith('/Otthonra.Benchmarks.dll'))throw new Error('The published benchmark helper is required.');
 const output=resolve(env.OTTHONRA_BENCHMARK_OUTPUT??'.local/street-performance');
 return {image,connection,helper,output};
}

export function parseCgroupSnapshot(text){
 const lines=String(text).trim().split(/\r?\n/), value=line=>/^\d+$/.test(line??'')?Number(line):null;
 const cpu=Object.fromEntries(lines.slice(2).map(line=>line.split(/\s+/)).filter(parts=>parts.length===2));
 return {memoryCurrentBytes:value(lines[0]),memoryPeakBytes:value(lines[1]),cpuUsageUsec:value(cpu.usage_usec),
  throttledUsec:value(cpu.throttled_usec),throttledPeriods:value(cpu.nr_throttled)};
}

export function benchmarkMarkdown(report){
 const lines=['# Street performance baseline','',
  `Source commit: \`${report.environment.commit??'local'}\`; whole Git tree: \`${report.environment.sourceTree??'not available'}\`.`,
  `API limit: **1 vCPU / 512 MiB**. MySQL 8.4 and the load generator share the GitHub runner (${report.environment.hostCpuCount} logical CPUs).`,
  '', '**This is a same-host CI baseline, not a Cloud Run / Cloud SQL capacity or network measurement.**',
  'Fresh processes reuse the host file cache and the already initialized disposable database. All data is fictional or the public street catalogue.',
  '', '## Fresh-process catalogue measurements',''];
 if(report.catalogue?.length){
  lines.push('| Attempt | Catalogue load | Retained managed increase | Working set after collection | Container memory peak |','| --- | ---: | ---: | ---: | ---: |');
  for(const [index,item] of report.catalogue.entries()){
   const after=item.memory?.afterCollection??{};
   const retained=after.managedHeapBytes==null?null:after.managedHeapBytes-(item.memory?.beforeLoad?.managedHeapBytes??0);
   lines.push(`| ${index+1} | ${item.failed?'failed':Number(item.loadDurationMs).toFixed(0)+' ms'} | ${mib(retained)} | ${mib(after.workingSetBytes)} | ${mib(item.memory?.afterQueries?.cgroupMemoryPeakBytes)} |`);
  }
 }else lines.push('No catalogue measurement completed.');
 lines.push('', '## API startup','', '| Phase | First ready response | Current memory at readiness | Container peak |','| --- | ---: | ---: | ---: |');
 for(const phase of report.startup??[])lines.push(`| ${phase.kind==='initial-install'?'First installation (includes imports and TEST fixtures)':`Fresh API process ${phase.attempt}, existing database`} | ${phase.readyMs.toFixed(0)} ms | ${mib(phase.metrics?.memoryCurrentBytes)} | ${mib(phase.metrics?.memoryPeakBytes)} |`);
 const cold=(report.startup??[]).filter(x=>x.kind==='existing-database');
 if(cold.length)lines.push('',`${cold.filter(x=>x.readyMs>20000).length}/${cold.length} existing-database starts exceeded the browser's current **20-second** deadline. This compares durations; it does not reproduce Cloud Run's pending-request queue.`);
 if(report.load){lines.push('',loadReportMarkdown(report.load));
  const samples=report.resourceSamples??[], peak=Math.max(0,...samples.map(x=>x.memoryPeakBytes??0));
  lines.push('',`Peak API cgroup memory observed through startup/load: **${mib(peak)}**. Samples include memory charged to the container, including page cache. Diagnostic sampling itself adds small overhead.`);
  lines.push('', '| Typers | Workload | Sampled API CPU, 1-core capacity | Sampled current memory maximum | Samples |','| ---: | --- | ---: | ---: | ---: |');
  for(const stage of report.load.stages){
   const points=samples.filter(point=>point.at>=stage.startedAt&&point.at<=stage.finishedAt),first=points[0],last=points.at(-1);
   const elapsed=points.length>1?Date.parse(last.at)-Date.parse(first.at):0;
   const cpu=elapsed>0&&first.cpuUsageUsec!=null&&last.cpuUsageUsec!=null?`${((last.cpuUsageUsec-first.cpuUsageUsec)/(elapsed*1000)*100).toFixed(1)}%`:'not available';
   lines.push(`| ${stage.users} | ${stage.workload} | ${cpu} | ${points.length?mib(Math.max(...points.map(point=>point.memoryCurrentBytes??0))):'not available'} | ${points.length} |`);
  }
 }
 lines.push('', '## Interpretation limits','',
  '- Virtual typers have think time and debounce; user count is not simultaneous HTTP request count. Actual throughput, overlap, generator lag and skipped work are reported separately.',
  '- CPU/memory limits apply to the API and catalogue helper. MySQL uses the shared runner, not Cloud SQL db-f1-micro resources. There is no SQL proxy or external network hop.',
  '- The load generator and database compete for runner resources. These results compare the current code under a stated workload, not a production service-level guarantee.',
  '- This baseline contains no alternative implementation. Later candidates must use the same corpus, limits and correctness checks.',
  '- No elapsed-time threshold is a CI correctness gate. Errors, timeouts, OOM and failed readiness remain visible findings.');
 if(report.failure)lines.push('',`**Measurement stopped:** ${report.failure}`);
 return lines.join('\n')+'\n';
}

async function command(binary,args,{timeout=15000,env=process.env}={}){
 try{return (await execFile(binary,args,{timeout,maxBuffer:2*1024*1024,env})).stdout.trim();}
 catch(error){const safe=new Error(`${binary==='docker'?'Docker':'Benchmark'} operation failed (${error.killed?'time limit':String(error.code??'unknown')}).`);safe.causeCode=error.code;throw safe;}
}
async function unusedPort(){return new Promise((resolve,reject)=>{const s=createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(error=>error?reject(error):resolve(port));});});}
async function inspectState(name){try{return JSON.parse(await command('docker',['inspect','--format','{{json .State}}',name]));}catch{return null;}}
async function cgroup(name){
 try{return parseCgroupSnapshot(await command('docker',['exec',name,'cat','/sys/fs/cgroup/memory.current','/sys/fs/cgroup/memory.peak','/sys/fs/cgroup/cpu.stat'],{timeout:5000}));}
 catch{return {memoryCurrentBytes:null,memoryPeakBytes:null,cpuUsageUsec:null,throttledUsec:null,throttledPeriods:null};}
}
async function ready(base,name,maximumMs){
 const started=performance.now();let attempts=0;
 while(performance.now()-started<maximumMs){
  attempts++;
  try{
   const response=await fetch(base+'/api/health',{redirect:'error',signal:AbortSignal.timeout(1500)});
   const value=await response.json();
   if(response.ok&&value.status==='ready'&&value.deployment==='test'&&value.streetCount===123354&&value.neighborhoodCount===4308)
    return {readyMs:performance.now()-started,readinessAttempts:attempts,dataset:{streetCount:value.streetCount,streetDatasetVersion:value.streetDatasetVersion,neighborhoodCount:value.neighborhoodCount,testDataVersion:value.testDataVersion}};
  }catch{}
  const state=await inspectState(name);
  if(state&&!state.Running)throw new Error(`The API container exited before readiness (exit ${state.ExitCode}, OOM ${state.OOMKilled===true}).`);
  await sleep(250);
 }
 throw new Error(`The API did not become ready within ${maximumMs/1000} seconds.`);
}

export async function runStreetBenchmark(environment=process.env){
 const config=validateBenchmarkEnvironment(environment), prefix=`otthonra-street-perf-${process.pid}-${randomBytes(3).toString('hex')}`;
 await mkdir(config.output,{recursive:true});await readFile(config.helper);
 const report={schemaVersion:1,startedAt:new Date().toISOString(),environment:{commit:environment.GITHUB_SHA??null,platform:process.platform,architecture:process.arch,hostCpuCount:cpus().length,hostTotalMemoryBytes:totalmem(),apiCpu:1,apiMemoryBytes:536870912,mysqlVersion:'8.4',network:'same-host-loopback',cloudResourcesUsed:false},catalogue:[],startup:[],resourceSamples:[]};
 const containers=new Set();let sampling=false,sampler=null,sampleFailure=null;
 const remove=async name=>{try{await command('docker',['rm','--force',name]);}catch{}containers.delete(name);};
 const sample=async name=>{const value={at:new Date().toISOString(),...(await cgroup(name))};report.resourceSamples.push(value);
  if(!Number.isFinite(value.memoryCurrentBytes)||!Number.isFinite(value.memoryPeakBytes)||value.memoryCurrentBytes<=0||value.memoryPeakBytes<=0)
   throw new Error('API cgroup memory measurement is unavailable; an unmeasured memory result is not accepted.');
  return value;};
 const persist=async()=>{await writeFile(resolve(config.output,'report.json'),JSON.stringify(report,null,2)+'\n');await writeFile(resolve(config.output,'report.md'),benchmarkMarkdown(report));};
 const apiEnv={...environment,ConnectionStrings__MySql:config.connection,
  ASPNETCORE_ENVIRONMENT:'Production',Deployment__Environment:'test',Database__Initialize:'true',Database__SeedDemo:'false',Database__SeedTestFixtures:'true',
  Credits__EnableDemoTopup:'true',K_REVISION:'street-performance-baseline-v1',Jwt__Key:'ci-only-disposable-street-performance-signing-key-2026',DOTNET_NOLOGO:'true',DOTNET_CLI_TELEMETRY_OPTOUT:'true'};
 try{
  report.environment.sourceTree=await command('git',['rev-parse','HEAD^{tree}']);
  for(let index=0;index<3;index++){
   const name=prefix+'-catalogue-'+index;containers.add(name);
   let raw;
   try{raw=await command('docker',['run','--name',name,'--network=none','--cpus=1','--memory=512m','--memory-swap=512m','--read-only',
    '--tmpfs','/tmp:rw,noexec,nosuid,size=32m','--volume',`${dirname(config.helper)}:/bench:ro`,'--entrypoint','dotnet',config.image,'/bench/Otthonra.Benchmarks.dll','catalog'],{timeout:90000});}
   catch(error){const state=await inspectState(name);report.catalogue.push({failed:true,exitCode:state?.ExitCode??null,oomKilled:state?.OOMKilled===true});throw error;}
   const result=JSON.parse(raw.split('\n').findLast(line=>line.startsWith('{'))??'null');
   if(!result||result.dataset?.count!==123354||!Number.isFinite(result.loadDurationMs)
    ||result.runtime?.cgroupMemoryLimitBytes!==536870912||result.runtime?.cgroupCpuLimit!==1)
    throw new Error('The catalogue helper returned an invalid measurement or unexpected resource limits.');
   report.catalogue.push(result);await remove(name);await persist();
   console.log(`Catalogue attempt ${index+1}: ${result.loadDurationMs.toFixed(0)} ms.`);
  }
  let activeName=null,baseUrl=null;
  for(let index=0;index<4;index++){
   const name=prefix+'-api-'+index,port=await unusedPort();containers.add(name);
   const env={...apiEnv,ASPNETCORE_URLS:`http://127.0.0.1:${port}`,ASPNETCORE_HTTP_PORTS:''};
   const started=performance.now();
   await command('docker',['run','--detach','--name',name,'--network=host','--cpus=1','--memory=512m','--memory-swap=512m',
    ...Object.keys(apiEnv).filter(key=>['ConnectionStrings__MySql','ASPNETCORE_ENVIRONMENT','Deployment__Environment','Database__Initialize','Database__SeedDemo','Database__SeedTestFixtures','Credits__EnableDemoTopup','K_REVISION','Jwt__Key','DOTNET_NOLOGO','DOTNET_CLI_TELEMETRY_OPTOUT'].includes(key)).flatMap(key=>['--env',key]),
    '--env','ASPNETCORE_URLS','--env','ASPNETCORE_HTTP_PORTS',config.image],{env});
   const base=`http://127.0.0.1:${port}`, phase=await ready(base,name,index===0?300000:120000);
   if(report.catalogue.some(item=>item.dataset?.version!==phase.dataset.streetDatasetVersion))
    throw new Error('The helper and API used different street dataset versions.');
   phase.readyMs=performance.now()-started;phase.kind=index===0?'initial-install':'existing-database';phase.attempt=index;phase.metrics=await sample(name);report.startup.push(phase);
   console.log(`${index===0?'Initial install':'Existing-database start '+index}: ${phase.readyMs.toFixed(0)} ms.`);await persist();
   if(index<3)await remove(name);else{activeName=name;baseUrl=base;}
  }
  sampling=true;sampler=(async()=>{while(sampling){await sample(activeName);if(sampling)await sleep(1000);}})().catch(error=>{sampleFailure=error;sampling=false;});
  report.load=await runStreetLoad({baseUrl,users:[10,50,100,300],stageSeconds:12,timeoutMs:5000,seed:20261128,
   onStage:stage=>{if(stage.phase==='complete')console.log(`Load: ${stage.users} virtual typers, ${stage.workload}.`);}});
  sampling=false;await sampler;sampler=null;await sample(activeName);
  if(sampleFailure)throw sampleFailure;
  const final=await inspectState(activeName);report.apiFinalState={running:final?.Running===true,exitCode:final?.ExitCode??null,oomKilled:final?.OOMKilled===true};
  if(!report.apiFinalState.running)throw new Error('The API stopped during the load measurement.');
  report.completed=true;return report;
 }catch(error){report.completed=false;report.failure=error.message;throw error;}
 finally{
  sampling=false;if(sampler)await sampler.catch(()=>{});
  report.finishedAt=new Date().toISOString();await persist();
  for(const name of containers)await remove(name);
 }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 runStreetBenchmark().catch(()=>{console.error('Street performance measurement stopped; see the sanitized report artifact.');process.exitCode=1;});
}
