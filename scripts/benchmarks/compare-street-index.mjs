#!/usr/bin/env node
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,copyFile,realpath} from 'node:fs/promises';
import {dirname,resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

const execute=promisify(execFile);
export const BASELINE_COMMIT='94c88e3e68078952684dd7bf5f9a03719a9e9d2c';
const PROJECT='backend/Otthonra.StreetIndexBenchmarks';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const mib=value=>(value/1048576).toFixed(2);
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];

async function command(file,args,{cwd=root,timeout=300000}={}){
 try{return await execute(file,args,{cwd,timeout,maxBuffer:4*1024*1024,
  env:{...process.env,DOTNET_NOLOGO:'true',DOTNET_CLI_TELEMETRY_OPTOUT:'true',OTTHONRA_STARTUP_DIAGNOSTICS:'false'}});}
 catch(error){
  // Build output may contain useful compiler errors, but the shared report never
  // contains the environment, command-line arguments, raw errors or build logs.
  if(file==='dotnet'&&typeof error.stdout==='string')process.stderr.write(error.stdout.slice(-8000));
  throw new Error(`${file==='dotnet'?'The .NET build or catalogue probe':'Source identity verification'} failed or exceeded its deadline.`);
 }
}
async function identity(cwd){
 const [commit,tree]=await Promise.all([command('git',['rev-parse','HEAD'],{cwd}),command('git',['rev-parse','HEAD^{tree}'],{cwd})]);
 return {commit:commit.stdout.trim(),tree:tree.stdout.trim()};
}
export function validateSample(sample){
 if(sample?.schemaVersion!==1||sample.count!==123354||sample.datasetVersion!=='e397f60ecfbbd8c0708137d9f87e19bb3f6634917a3cab7b594f6c1d1ff7a0a7'
  ||!(/^[a-f0-9]{64}$/).test(sample.catalogueHash??'')||!(/^[a-f0-9]{64}$/).test(sample.resultHash??'')||sample.queryCount!==272)
  throw new Error('The probe did not measure the pinned full catalogue and fixed query corpus.');
 for(const key of ['loadMs','cpuMs','allocatedBytes','heapBeforeBytes','heapAfterCollectionBytes','retainedHeapDeltaBytes','workingSetBeforeCollectionBytes','workingSetAfterCollectionBytes'])
  if(!Number.isFinite(sample.cold?.[key])||sample.cold[key]<0)throw new Error(`Missing or invalid cold metric: ${key}.`);
 for(const key of ['elapsedMs','cpuMs','operations','operationsPerSecond','latencyP50Ms','latencyP95Ms','latencyP99Ms','allocatedBytes','resultCount'])
  if(!Number.isFinite(sample.warm?.[key])||sample.warm[key]<0)throw new Error(`Missing or invalid warm metric: ${key}.`);
 if(sample.warm.operations<1||sample.warm.elapsedMs<=0)throw new Error('No warm search operation was measured.');
 return sample;
}
export function summarize(samples){
 if(samples.length!==3)throw new Error('Three fresh catalogue processes are required for each implementation.');
 samples.forEach(validateSample);
 const result={};
 for(const section of ['cold','warm'])result[section]=Object.fromEntries(Object.keys(samples[0][section]).map(key=>[key,median(samples.map(s=>s[section][key]))]));
 return result;
}
export function verifyParity(groups){
 const samples=Object.values(groups).flatMap(group=>group.samples);
 if(samples.length!==6)throw new Error('Both implementations must have three complete samples.');
 samples.forEach(validateSample);
 for(const field of ['catalogueHash','resultHash','queryCount','datasetVersion','count'])
  if(samples.some(sample=>sample[field]!==samples[0][field]))throw new Error(`Baseline/candidate catalogue or ordered search results differ (${field}).`);
 return {catalogueHash:samples[0].catalogueHash,resultHash:samples[0].resultHash,queryCount:samples[0].queryCount};
}
export function markdown(report){
 const lines=['# Prebuilt street index: before and after','',
  'This comparison uses the same package-free .NET probe and the same GitHub Actions runner. Each implementation is measured in three fresh processes. No database, HTTP server, Google Cloud service or credentials are used.','',
  `Baseline source: \`${report.baseline?.commit??BASELINE_COMMIT}\`; candidate source: \`${report.candidate?.commit??'unknown'}\`.`,
  `Probe SHA-256: \`${report.probeSha256??'unknown'}\`.`,
  '', 'The cold stopwatch covers first full StreetCatalog load, not the whole API/Cloud Run startup. Retained managed heap is measured after full GC. Allocated bytes are cumulative allocations, not simultaneously occupied RAM. The runner is not restricted to the Cloud Run CPU/memory limits.'];
 if(report.parity)lines.push('',`Full catalogue metadata and ordered results of all ${report.parity.queryCount} corpus queries are identical in all six runs.`);
 if(report.groups?.baseline?.summary&&report.groups?.candidate?.summary){
  const a=report.groups.baseline.summary,b=report.groups.candidate.summary;
  lines.push('','Medians of three processes:','','| Metric | Baseline | Candidate |','|---|---:|---:|',
   `| Cold catalogue load | ${a.cold.loadMs.toFixed(1)} ms | ${b.cold.loadMs.toFixed(1)} ms |`,
   `| Cold process CPU | ${a.cold.cpuMs.toFixed(1)} ms | ${b.cold.cpuMs.toFixed(1)} ms |`,
   `| Retained managed heap increase | ${mib(a.cold.retainedHeapDeltaBytes)} MiB | ${mib(b.cold.retainedHeapDeltaBytes)} MiB |`,
   `| Process working set after GC | ${mib(a.cold.workingSetAfterCollectionBytes)} MiB | ${mib(b.cold.workingSetAfterCollectionBytes)} MiB |`,
   `| Cumulative cold allocations | ${mib(a.cold.allocatedBytes)} MiB | ${mib(b.cold.allocatedBytes)} MiB |`,
   `| Warm in-process searches/second | ${a.warm.operationsPerSecond.toFixed(0)} | ${b.warm.operationsPerSecond.toFixed(0)} |`,
   `| Warm search p95 | ${a.warm.latencyP95Ms.toFixed(3)} ms | ${b.warm.latencyP95Ms.toFixed(3)} ms |`,
   '', 'Warm throughput is a sequential, five-second in-process corpus workload, not concurrent browser or HTTP capacity. Build/generation work is deliberately outside the runtime cold-load stopwatch. No absolute timing threshold is used; source/result parity is mandatory.');
 }
 if(report.failure)lines.push('',`Measurement failed: ${report.failure}`);
 return lines.join('\n')+'\n';
}
async function publishProbe(apiRoot,probeRoot,out){
 await mkdir(probeRoot,{recursive:true});
 for(const file of ['Otthonra.StreetIndexBenchmarks.csproj','Program.cs'])await copyFile(resolve(root,PROJECT,file),resolve(probeRoot,file));
 await command('dotnet',['publish',resolve(probeRoot,'Otthonra.StreetIndexBenchmarks.csproj'),'-c','Release','-o',out,
  `-p:ApiProject=${resolve(apiRoot,'backend/Otthonra.Api/Otthonra.Api.csproj')}`]);
 return resolve(out,'Otthonra.StreetIndexBenchmarks.dll');
}
export async function compare({baselineDirectory=resolve(root,'.local/street-index-baseline'),outputDirectory=resolve(root,'.local/street-index-performance')}={}){
 const baselineRoot=await realpath(baselineDirectory),output=resolve(outputDirectory);
 if(baselineRoot===root||!relative(root,output)||relative(root,output).startsWith('..')||isAbsolute(relative(root,output)))
  throw new Error('The baseline must be separate and benchmark output must be inside this checkout.');
 await mkdir(output,{recursive:true});
 const report={schemaVersion:1,startedAt:new Date().toISOString(),baseline:await identity(baselineRoot),candidate:await identity(root),
  probeSha256:createHash('sha256').update(await readFile(resolve(root,PROJECT,'Program.cs'))).digest('hex'),groups:{baseline:{samples:[]},candidate:{samples:[]}}};
 try{
  if(report.baseline.commit!==BASELINE_COMMIT)throw new Error('The baseline checkout does not match the fixed pre-optimization commit.');
  const binaries={};
  for(const kind of ['baseline','candidate'])binaries[kind]=await publishProbe(kind==='baseline'?baselineRoot:root,resolve(output,`${kind}-probe`),resolve(output,`${kind}-published`));
  // Alternate pair order to reduce bias from the runner warming up over time.
  for(let round=0;round<3;round++)for(const kind of round%2?['candidate','baseline']:['baseline','candidate']){
   const path=resolve(output,`${kind}-${round+1}.json`);
   const {stdout}=await command('dotnet',[binaries[kind],'--output',path],{timeout:90000});
   const sample=validateSample(JSON.parse(await readFile(path,'utf8')));report.groups[kind].samples.push(sample);
   process.stdout.write(`${kind} ${round+1}/3: ${stdout.trim()}\n`);
  }
  report.parity=verifyParity(report.groups);
  for(const kind of ['baseline','candidate'])report.groups[kind].summary=summarize(report.groups[kind].samples);
 }catch(error){report.failure=error.message;throw error;}
 finally{
  report.finishedAt=new Date().toISOString();
  await writeFile(resolve(output,'report.json'),JSON.stringify(report,null,2)+'\n');
  await writeFile(resolve(output,'report.md'),markdown(report));
 }
 return report;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{await compare();}catch(error){process.stderr.write(error.message+'\n');process.exitCode=1;}
}
