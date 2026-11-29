/** Two bounded, read-only public health requests; never deploys or changes Cloud Run scaling. */
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,writeFile,mkdir,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';

const execute=promisify(execFile),origin='https://otthonra-api-dev-120611818277.europe-west1.run.app',path='/api/health';
const maximumBytes=65536,previewBytes=2048;
const knownCodes=new Set(['ECONNREFUSED','ECONNRESET','ETIMEDOUT','ENOTFOUND','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','ABORT_ERR','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','DEPTH_ZERO_SELF_SIGNED_CERT']);
const limitError=()=>Object.assign(new Error('Response size limit exceeded'),{category:'body_limit'});
function failure(error){
 const candidate=error?.cause?.code??error?.code,code=knownCodes.has(candidate)?candidate:undefined;
 let category='failed';
 if(error?.category==='body_limit'||candidate===63||candidate==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')category='body_limit';
 else if(error?.name==='TimeoutError'||error?.name==='AbortError'||error?.killed||candidate===28||/TIMEOUT|TIMEDOUT|ABORT_ERR/.test(code??''))category='timeout';
 else if([35,51,58,60,77].includes(candidate)||/CERT|SIGNATURE/.test(code??''))category='certificate';
 else if([5,6,7,52,55,56].includes(candidate)||code)category='network';
 return {category,...(code?{code}:Number.isInteger(candidate)&&candidate>=0&&candidate<=255?{code:candidate}:{})};
}
function headersFrom(get){
 const selected={};
 for(const [source,key] of [['server','server'],['content-type','contentType']]){const value=get(source);if(typeof value==='string'&&/^[\x20-\x7e]{1,160}$/.test(value))selected[key]=value;}
 const trace=get('x-cloud-trace-context');if(typeof trace==='string'&&/^[a-f0-9]{32}(?:\/[0-9]{1,20})?(?:;o=[01])?$/.test(trace))selected.cloudTrace=trace;
 return selected;
}
function preview(result,bytes){
 result.bodyBytes=bytes.length;
 const normalized=Buffer.from(bytes.subarray(0,previewBytes).toString('utf8'));
 result.bodyPreview=new TextDecoder().decode(normalized.subarray(0,previewBytes),{stream:true});
}
async function boundedFile(file){const info=await stat(file);if(info.size>maximumBytes)throw limitError();return readFile(file);}

export async function runHttpCheck({fetch:fetcher=fetch,execute:runner=execute,now=()=>new Date(),monotonic=()=>performance.now(),environment=process.env,onEvent=()=>{}}={}){
 const report={schemaVersion:1,createdAt:now().toISOString(),readOnly:true,target:{origin,path},nodeVersion:process.version,
  proxyEnvironment:Object.fromEntries(['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','http_proxy','https_proxy','all_proxy','no_proxy','NODE_USE_ENV_PROXY'].map(key=>[key,Boolean(environment[key])]))};
 report.proxyEnvironment.nodeOptionsUseEnvProxy=/--use-env-proxy(?:\s|$)/.test(environment.NODE_OPTIONS??'');
 const begin=()=>({url:origin+path+'?otthonra_http_check='+randomBytes(12).toString('hex'),startedAt:now().toISOString(),status:null,elapsedMs:null,headers:{},bodyPreview:'',bodyBytes:0});
 onEvent('Node HTTP-ellenőrzés indul (legfeljebb 55 másodperc).');report.node=begin();let start=monotonic();
 try{
  const response=await fetcher(report.node.url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(55000),headers:{Accept:'application/json'}});
  report.node.status=response.status;report.node.headers=headersFrom(key=>response.headers.get(key));
  if(Number(response.headers.get('content-length')??0)>maximumBytes)throw limitError();
  const reader=response.body?.getReader(),chunks=[];let bytes=0;
  if(reader)try{while(true){const item=await reader.read();if(item.done)break;bytes+=item.value.byteLength;if(bytes>maximumBytes){await reader.cancel();throw limitError();}chunks.push(Buffer.from(item.value));}}finally{reader.releaseLock();}
  preview(report.node,Buffer.concat(chunks));
 }catch(error){report.node.error=failure(error);}
 report.node.elapsedMs=Math.round(Math.max(0,monotonic()-start)*1000)/1000;
 onEvent('curl HTTP-ellenőrzés indul (legfeljebb 55 másodperc).');report.curl=begin();start=monotonic();let directory;
 try{
  directory=await mkdtemp(join(tmpdir(),'otthonra-http-check-'));
  const headerFile=join(directory,'headers'),bodyFile=join(directory,'body');let output='';
  try{output=(await runner('curl',['--silent','--show-error','--connect-timeout','10','--max-time','55','--max-filesize',String(maximumBytes),
   '--dump-header',headerFile,'--output',bodyFile,'--write-out','%{http_code}\t%{time_total}\n',report.curl.url],{timeout:56000,maxBuffer:65536})).stdout;}
  catch(error){report.curl.error=failure(error);if(typeof error?.stdout==='string')output=error.stdout;}
  const match=/^([0-9]{3})\t([0-9]+(?:\.[0-9]+)?)\s*$/.exec(output);
  if(match){const status=Number(match[1]);report.curl.status=status>=100&&status<=599?status:null;report.curl.elapsedMs=Math.round(Number(match[2])*1000000)/1000;}
  else if(!report.curl.error)report.curl.error={category:'failed'};
  try{
   const raw=(await boundedFile(headerFile)).toString('utf8'),blocks=raw.trim().split(/\r?\n\r?\n/),values=new Map();
   for(const line of blocks.at(-1)?.split(/\r?\n/)??[]){const index=line.indexOf(':');if(index>0)values.set(line.slice(0,index).toLowerCase(),line.slice(index+1).trim());}
   report.curl.headers=headersFrom(key=>values.get(key));preview(report.curl,await boundedFile(bodyFile));
  }catch(error){if(error?.category==='body_limit'||!report.curl.error)report.curl.error=failure(error);}
 }catch(error){report.curl.error=failure(error);}
 finally{if(directory)await rm(directory,{recursive:true,force:true}).catch(()=>{});}
 report.curl.elapsedMs??=Math.round(Math.max(0,monotonic()-start)*1000)/1000;
 report.finishedAt=now().toISOString();return report;
}

async function main(){
 const report=await runHttpCheck({onEvent:message=>console.log(message)}),output=fileURLToPath(new URL('../../.local/gcp/cold-start/',import.meta.url));
 await mkdir(output,{recursive:true,mode:0o700});await writeFile(join(output,'http-check.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});
 for(const client of ['node','curl']){const value=report[client];console.log(`${client}: HTTP ${value.status??'nincs válasz'}; ${value.elapsedMs} ms${value.error?'; '+value.error.category:''}`);}
 console.log('Jelentés: '+join(output,'http-check.json'));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('A HTTP-ellenőrzés jelentése nem készíthető el.');process.exitCode=1;});
