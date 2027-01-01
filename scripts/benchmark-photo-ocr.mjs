// Run prepared synthetic images in fresh, networkless Linux containers. The tiny
// measurement image mounts the host's runtime/libraries read-only; it deliberately
// does not download an image or pretend to be the deployed Cloud Run revision.
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync, existsSync, lstatSync, symlinkSync, copyFileSync} from 'node:fs';
import {resolve, dirname, basename, join} from 'node:path';

const options={fixtures:'.local/photo-bench/fixtures',output:'.local/photo-bench/results.json',assembly:'.local/backend-unit-validation/bin/Otthonra.PhotoBench/release/Otthonra.PhotoBench.dll',iterations:5,memory:'512m',cpus:'1'};
for(let index=2;index<process.argv.length;index++){
 const name=process.argv[index];if(name==='--help'){console.log('node scripts/benchmark-photo-ocr.mjs --dotnet-root DIR [--assembly DLL] [--fixtures DIR] [--output JSON] [--iterations 5] [--memory 512m] [--cpus 1] [--case FILE]');process.exit(0);}
 const key=name.slice(2);if(!name.startsWith('--')||!['dotnet-root','assembly','fixtures','output','iterations','memory','cpus','case'].includes(key)||++index>=process.argv.length)throw new Error('Invalid benchmark option');
 options[key]=process.argv[index];
}
if(!options['dotnet-root']||!Number.isInteger(Number(options.iterations))||Number(options.iterations)<2||Number(options.iterations)>30||!/^\d+[mg]$/.test(options.memory)||!/^\d+(?:\.\d+)?$/.test(options.cpus))throw new Error('Supply a .NET runtime and bounded measurement limits');
const runtime=resolve(options['dotnet-root']),assembly=resolve(options.assembly),fixtures=resolve(options.fixtures),output=resolve(options.output),work=resolve('.local/photo-bench');
if(!existsSync(join(runtime,'dotnet'))||!existsSync(assembly))throw new Error('Build the benchmark and supply its .NET runtime first');
const manifest=JSON.parse(readFileSync(join(fixtures,'manifest.json'),'utf8'));
const sourceCases=manifest.fixtures??manifest.cases;
if(!Array.isArray(sourceCases)||sourceCases.length<1||sourceCases.length>20)throw new Error('Unexpected fixture manifest');
const files=sourceCases.map(item=>typeof item==='string'?item:item.file??item.filename??item.name);
if(files.some(file=>typeof file!=='string'||basename(file)!==file||!existsSync(join(fixtures,file))))throw new Error('Unsafe or missing fixture');
const selected=options.case?files.filter(file=>file===options.case):files;if(!selected.length)throw new Error('Unknown fixture');
const dockerEnvironment={...process.env};for(const key of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'])delete dockerEnvironment[key];
const dockerPrefix=['--host=unix:///var/run/docker.sock'];
function docker(args,{input,timeout=240000}={}){return spawnSync('docker',[...dockerPrefix,...args],{env:dockerEnvironment,input,encoding:'utf8',timeout,maxBuffer:2*1024*1024});}
const version=docker(['info','--format','{{.ServerVersion}}']);if(version.status!==0)throw new Error('The local Docker daemon is unavailable');
mkdirSync(work,{recursive:true});const rootfs=join(work,'rootfs');
for(const directory of ['usr','etc','var/lib/dpkg','dotnet','bench','data','tmp'])mkdirSync(join(rootfs,directory),{recursive:true});
for(const [name,target]of [['lib','usr/lib'],['lib64','usr/lib64'],['bin','usr/bin'],['sbin','usr/sbin']])if(!lstatSync(join(rootfs,name),{throwIfNoEntry:false}))symlinkSync(target,join(rootfs,name));
copyFileSync('/etc/os-release',join(rootfs,'etc/os-release'));
const image='otthonra-photo-ocr-bench:local-v1';
if(docker(['image','inspect',image]).status!==0){
 const archive=execFileSync('tar',['-C',rootfs,'-cf','-','.'],{maxBuffer:1024*1024});
 const imported=docker(['import','-',image],{input:archive});if(imported.status!==0)throw new Error('Cannot prepare the local measurement image');
}
const results=[];
const metadata={schemaVersion:1,measuredAt:new Date().toISOString(),limits:{memory:options.memory,cpus:options.cpus,swap:false},environment:'Fresh Linux containers using the host native libraries and .NET runtime; not a deployed Cloud Run/API measurement',warmCatalog:true,iterations:Number(options.iterations),dockerVersion:version.stdout.trim(),results};
mkdirSync(dirname(output),{recursive:true});
measurements: for(const file of selected)for(const mode of ['baseline','ocr']){
 const args=['run','--rm','--memory',options.memory,'--memory-swap',options.memory,'--cpus',options.cpus,'--pids-limit','128','--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--user',`${process.getuid()}:${process.getgid()}`,'--tmpfs','/tmp:rw,noexec,nosuid,size=32m'];
 for(const [source,target]of [['/usr','/usr'],[runtime,'/dotnet'],[dirname(assembly),'/bench'],[fixtures,'/data'],['/var/lib/dpkg/status','/var/lib/dpkg/status'],['/etc/ld.so.cache','/etc/ld.so.cache']])args.push('--mount',`type=bind,src=${source},dst=${target},readonly`);
 args.push('--env','DOTNET_ROOT=/dotnet','--env','TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata','--env','OMP_THREAD_LIMIT=1',image,'/dotnet/dotnet',`/bench/${basename(assembly)}`,'--input',`/data/${file}`,'--mode',mode,'--iterations',String(options.iterations),'--warm-catalog','--collect-after');
 const began=Date.now(),run=docker(args);let report=null;
 try{report=JSON.parse(run.stdout.trim());}catch{}
 const result={file,mode,exitCode:run.status,elapsedProcessMs:Date.now()-began,report,failed:run.status!==0};results.push(result);writeFileSync(output,JSON.stringify(metadata,null,2)+'\n');
 console.log(JSON.stringify({file,mode,status:run.status===0?'passed':'failed',exitCode:run.status,processMs:result.elapsedProcessMs,coldMs:report?.timing?.firstColdLatencyMs,peakMiB:report?.memory?.actualProcessPeakWorkingSet64Bytes/1048576||null,cgroupPeakMiB:report?.memory?.cgroupMemoryPeakBytes/1048576||null}));
 if(run.status!==0){console.error('Measurement failed; see the partial JSON report. No image contents or process environment were logged.');process.exitCode=1;break measurements;}
}
