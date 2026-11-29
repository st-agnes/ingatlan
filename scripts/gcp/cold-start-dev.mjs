/** Bounded same-revision cold-start probe for the existing Otthonra TEST service. */
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {readDevConfig,validateDevConfig} from './prepare-site.mjs';

const execute=promisify(execFile);
const resourceLabels={app:'otthonra',environment:'dev','managed-by':'otthonra-bootstrap'};
const DIAGNOSTIC='otthonra-startup-v1';
const runnerMetadata=Object.freeze({runnerVersion:'20261129-forced-startup-proof-v3',scalingTransport:'cloud-run-v2-rest-explicit-restore-limits',
 scriptSha256:createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex')});
export const coldStartRunnerInfo=()=>({...runnerMetadata});
function savedRunnerInfo(value){
 if(!value||typeof value.runnerVersion!=='string'||value.runnerVersion.length>80||!/^\d{8}-[a-z0-9]+(?:-[a-z0-9]+){1,12}$/.test(value.runnerVersion)
  ||typeof value.scalingTransport!=='string'||!/^cloud-run-v2-rest-[a-z0-9-]{1,64}$/.test(value.scalingTransport)||!/^[a-f0-9]{64}$/.test(value.scriptSha256??''))return null;
 return {runnerVersion:value.runnerVersion,scalingTransport:value.scalingTransport,scriptSha256:value.scriptSha256};
}
class ColdStartError extends Error {}
const publicFailure=error=>error instanceof ColdStartError?error.message:'A mérés egy műveleti hibával megszakadt; az érzékeny hibaszöveget nem mentettük el.';
const delay=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));
const validDate=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
function preciseTimestampMs(value){
 const milliseconds=Date.parse(value),fraction=/\.(\d{4,})(?:Z|[+-]\d{2}:\d{2})$/.exec(value??'')?.[1];
 return milliseconds+(fraction?Number('0.'+fraction.slice(3)):0);
}
const safeRevision=value=>typeof value==='string'&&/^otthonra-api-dev-[a-z0-9-]{1,47}$/.test(value);

function fixedConfig(input){
 const config=validateDevConfig(input);
 if(config.projectId!=='ingatlan-513620'||config.projectNumber!=='120611818277'||config.region!=='europe-west1'||config.serviceName!=='otthonra-api-dev')
  throw new ColdStartError('Csak az ingatlan-513620 projekt meglévő otthonra-api-dev tesztszolgáltatása mérhető.');
 return config;
}

function routeSignature(service){
 return JSON.stringify((service.status?.traffic??[]).map(item=>({revisionName:item.revisionName??null,tag:item.tag??null,
  percent:item.percent??0,latestRevision:item.latestRevision===true})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
}

function ownedMetadata(config,service){
 const metadata=service?.metadata,labels=metadata?.labels??{};
 if(metadata?.name!==config.serviceName||String(metadata?.namespace)!==config.projectNumber||labels['cloud.googleapis.com/location']!==config.region
  ||Object.entries(resourceLabels).some(([key,value])=>labels[key]!==value))
  throw new ColdStartError('A szolgáltatás nem az előkészítő által kezelt Otthonra tesztszolgáltatás.');
 return metadata;
}

const integerText=value=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?String(value):typeof value==='string'&&/^(?:0|[1-9][0-9]{0,14})$/.test(value)?value:null;
const conditionStatus=value=>['True','False','Unknown'].includes(value)?value:'Missing';
const controlKeys=['serviceMinInstances','revisionMinInstances','serviceMaxInstances','revisionMaxInstances','manualInstanceCount','generation','observedGeneration'];
const identity=config=>({projectId:config.projectId,projectNumber:config.projectNumber,region:config.region,serviceName:config.serviceName});
function validMaximumAnnotations(service){
 const annotations=service.metadata?.annotations??{},revision=service.spec?.template?.metadata?.annotations??{};
 return [[annotations,'run.googleapis.com/maxScale'],[revision,'autoscaling.knative.dev/maxScale']].every(([values,key])=>!Object.hasOwn(values,key)||integerText(values[key])!==null);
}
function normalizedRestoreLimits(value){
 const minimum=value?.serviceMinInstances,maximum=integerText(value?.serviceMaxInstances);
 if(!value||!Object.hasOwn(value,'serviceMinInstances')||minimum!==null&&integerText(minimum)!=='0'
  ||maximum===null||Number(maximum)<1||Number(maximum)>2147483647)
  throw new ColdStartError('Az eredeti skálázási korlátok nem állíthatók vissza biztonságosan: 0 minimum és kifejezetten megadott pozitív maximum szükséges.');
 return {minInstanceCount:0,maxInstanceCount:Number(maximum)};
}

/** Control-plane metadata only: never includes environment, secrets or condition messages. */
export function inspectColdStartMetadata(input,service){
 const config=fixedConfig(input),metadata=ownedMetadata(config,service),annotations=metadata.annotations??{},templateAnnotations=service.spec?.template?.metadata?.annotations??{};
 const generation=integerText(metadata.generation),observedGeneration=integerText(service.status?.observedGeneration);
 const readyStatus=conditionStatus(service.status?.conditions?.find(item=>item.type==='Ready')?.status);
 return {...identity(config),revisionName:safeRevision(service.status?.latestReadyRevisionName)?service.status.latestReadyRevisionName:null,
  latestCreatedRevisionName:safeRevision(service.status?.latestCreatedRevisionName)?service.status.latestCreatedRevisionName:null,
  scalingMode:['automatic','manual'].includes(annotations['run.googleapis.com/scalingMode']??'automatic')?annotations['run.googleapis.com/scalingMode']??'automatic':'unknown',
  manualInstanceCount:integerText(annotations['run.googleapis.com/manualInstanceCount']),
  serviceMinInstances:integerText(annotations['run.googleapis.com/minScale']),revisionMinInstances:integerText(templateAnnotations['autoscaling.knative.dev/minScale']),
  serviceMaxInstances:integerText(annotations['run.googleapis.com/maxScale']),revisionMaxInstances:integerText(templateAnnotations['autoscaling.knative.dev/maxScale']),
  generation,observedGeneration,readyStatus,limitsValid:validMaximumAnnotations(service),reconciled:generation!==null&&generation===observedGeneration&&readyStatus==='True'};
}

function savedControlMetadata(config,value){
 if(!value||Object.entries(identity(config)).some(([key,expected])=>value[key]!==expected))return null;
 const result={...identity(config),revisionName:safeRevision(value.revisionName)?value.revisionName:null,
  latestCreatedRevisionName:safeRevision(value.latestCreatedRevisionName)?value.latestCreatedRevisionName:null,
  scalingMode:['automatic','manual','unknown'].includes(value.scalingMode)?value.scalingMode:'unknown'};
 for(const key of controlKeys)result[key]=integerText(value[key]);
 if(typeof value.limitsValid==='boolean')result.limitsValid=value.limitsValid;
 result.readyStatus=conditionStatus(value.readyStatus);
 result.reconciled=result.generation!==null&&result.generation===result.observedGeneration&&result.readyStatus==='True';
 return result;
}

function savedTargetMetadata(required,source){
 const result={...required,revisionName:source.revisionName};
 if(Number.isSafeInteger(source.minInstances)&&source.minInstances>=0&&source.minInstances<=1000000)result.minInstances=source.minInstances;
 if(['automatic','manual'].includes(source.scalingMode))result.scalingMode=source.scalingMode;
 for(const key of ['manualInstanceCount','maxInstances','revisionMaxInstances']){
  if(Object.hasOwn(source,key)&&(source[key]===null||integerText(source[key])!==null))result[key]=source[key]===null?null:integerText(source[key]);
 }
 if(Number.isSafeInteger(source.tagCount)&&source.tagCount>=0&&source.tagCount<=1000)result.tagCount=source.tagCount;
 if(typeof source.trafficSignature==='string'&&source.trafficSignature.length<=131072){
  try{
   const rows=JSON.parse(source.trafficSignature),keys=['revisionName','tag','percent','latestRevision'];
   if(Array.isArray(rows)&&rows.length<=1000&&rows.every(row=>row&&typeof row==='object'&&Object.keys(row).every(key=>keys.includes(key))
    &&(row.revisionName===null||safeRevision(row.revisionName))&&(row.tag===null||typeof row.tag==='string'&&/^[a-z][a-z0-9-]{0,62}$/.test(row.tag))
    &&Number.isInteger(row.percent)&&row.percent>=0&&row.percent<=100&&typeof row.latestRevision==='boolean'))result.trafficSignature=source.trafficSignature;
  }catch{}
 }
 return result;
}

function describeTarget(config,service){
 const metadata=ownedMetadata(config,service),annotations=metadata.annotations??{},template=service?.spec?.template;
 const active=(service.status?.traffic??[]).filter(item=>Number(item.percent??0)>0);
 const revisionName=service.status?.latestReadyRevisionName;
 if(!validMaximumAnnotations(service))throw new ColdStartError('A szolgáltatás vagy a revízió maximális példányszámának formátuma nem értelmezhető. Ellenőrizd a --inspect jelentést.');
 if(active.length!==1||active[0].percent!==100||active[0].revisionName!==revisionName||!safeRevision(revisionName)
  ||service.status?.latestCreatedRevisionName&&service.status.latestCreatedRevisionName!==revisionName)
  throw new ColdStartError('A méréshez egyetlen, 100% forgalmat kapó, kész legújabb revízió kell. Folyamatban levő deploy vagy megosztott forgalom nem mérhető.');
 const api=template?.spec?.containers?.find(container=>container.name==='api');
 if(!api?.env?.some(entry=>entry.name==='OTTHONRA_STARTUP_DIAGNOSTICS'&&entry.value==='true'))
  throw new ColdStartError('A célrevízión nincs bekapcsolva az OTTHONRA_STARTUP_DIAGNOSTICS diagnosztika.');
 const serviceMinimum=Number(annotations['run.googleapis.com/minScale']??0);
 const revisionMinimum=Number(template?.metadata?.annotations?.['autoscaling.knative.dev/minScale']??0);
 if(serviceMinimum!==0||revisionMinimum!==0)throw new ColdStartError('A méréshez a szolgáltatás és a célrevízió minimum példányszáma is 0 legyen.');
 const scalingMode=annotations['run.googleapis.com/scalingMode']??'automatic';
 return {projectId:config.projectId,projectNumber:config.projectNumber,region:config.region,serviceName:config.serviceName,
  revisionName,origin:`https://${config.serviceName}-${config.projectNumber}.${config.region}.run.app`,minInstances:0,
  scalingMode,manualInstanceCount:annotations['run.googleapis.com/manualInstanceCount']??null,
  maxInstances:annotations['run.googleapis.com/maxScale']??null,revisionMaxInstances:template?.metadata?.annotations?.['autoscaling.knative.dev/maxScale']??null,
  trafficSignature:routeSignature(service),tagCount:(service.status?.traffic??[]).filter(item=>item.tag).length};
}

export function inspectColdStartTarget(input,service){
 const target=describeTarget(fixedConfig(input),service);
 if(target.scalingMode!=='automatic')throw new ColdStartError('A szolgáltatás jelenleg nem automatikus skálázású. Előbb ellenőrizd és állítsd vissza a normál állapotát.');
 return target;
}

export function googleCloudFailure(error,args){
 const operation=args[0]==='logging'?'logging read':args.slice(0,3).join(' ');
 const stderr=typeof error?.stderr==='string'?error.stderr.slice(0,16384):'';
 let category='failed',reason='a parancs hibával tért vissza';
 if(error?.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'){category='output_limit';reason='a válasz meghaladta a megengedett kimenetméretet';}
 else if(error?.killed||error?.code==='ETIMEDOUT'){category='timeout';reason='a parancs elérte az időkorlátot';}
 else if(error?.code==='ENOENT'){category='not_found';reason='a gcloud parancs nem található';}
 else if(/UNAUTHENTICATED|invalid_grant|reauthentication|active account|auth login|invalid authentication credentials/i.test(stderr)){category='authentication';reason='Google-bejelentkezés szükséges';}
 else if(/PERMISSION_DENIED|permission denied|does not have permission|not have.*permission|logging\.logEntries\.list/i.test(stderr)){category='permission';reason='a fióknak nincs megfelelő jogosultsága';}
 else if(/INVALID_ARGUMENT|unrecognized arguments|invalid filter|syntax error|parse error/i.test(stderr)){category='syntax';reason='a Google elutasította a parancs vagy a lekérdezés formátumát';}
 else if(/RESOURCE_EXHAUSTED|quota exceeded|rate limit|too many requests/i.test(stderr)){category='quota';reason='a Google kérési korlátot jelzett';}
 else if(/NOT_FOUND|not found/i.test(stderr)){category='not_found';reason='a Google nem találta a kért erőforrást';}
 else if(/connection refused|connection reset|timed out|deadline exceeded|unavailable|name resolution|network is unreachable/i.test(stderr)){category='network';reason='hálózati vagy Google-szolgáltatási hiba történt';}
 const exitCode=Number.isInteger(error?.code)&&error.code>=0&&error.code<=255?error.code:null;
 return Object.assign(new ColdStartError(`A Google Cloud művelet nem sikerült (${operation}): ${reason} [${category}${exitCode===null?'':', kilépési kód: '+exitCode}].`),{category,...(exitCode===null?{}:{exitCode})});
}
async function gcloud(args,timeout=30000,runner=execute){
 try{return (await runner('gcloud',args,{timeout,maxBuffer:2*1024*1024})).stdout;}
 catch(error){throw googleCloudFailure(error,args);}
}
const selectors=config=>['--project',config.projectId,'--region',config.region];
async function describeService(config){
 return JSON.parse(await gcloud(['run','services','describe',config.serviceName,...selectors(config),'--format=json','--quiet']));
}
/** Restore captured auto-scaling bounds explicitly when leaving manual mode; never update revision or traffic fields. */
export async function updateColdStartScaling(input,value,{restoreLimits,limitsOnly=false,execute:runner=execute,fetch:request=fetch,sleep=delay,monotonic=()=>performance.now()}={}){
 const config=fixedConfig(input);
 if(!['0','auto'].includes(value))throw new ColdStartError('Csak 0 példány vagy automatikus skálázás választható a méréshez.');
 if(typeof limitsOnly!=='boolean'||limitsOnly&&value!=='auto')throw new ColdStartError('A külön korlát-visszaállítás csak automatikus skálázás mellett használható.');
 const limits=value==='auto'?normalizedRestoreLimits(restoreLimits):null;
 const started=monotonic();
 const remaining=()=>{
  const result=60000-(monotonic()-started);
  if(!Number.isFinite(result)||result<=0)throw new ColdStartError('A skálázási művelet elérte a 60 másodperces időkorlátot.');
  return Math.max(1,Math.floor(result));
 };
 const token=(await gcloud(['auth','print-access-token','--quiet'],Math.min(15000,remaining()),runner)).trim();
 if(token.length>16384||!/^[-A-Za-z0-9._~+/]+={0,}$/.test(token))throw new ColdStartError('A Google hozzáférési tokenje hiányzik vagy nem értelmezhető; nem küldtünk skálázási kérést.');
 const service=`projects/${config.projectId}/locations/${config.region}/services/${config.serviceName}`;
 const operationPattern=new RegExp(`^projects/(?:${config.projectId}|${config.projectNumber})/locations/${config.region}/operations/[A-Za-z0-9_-]{1,128}$`);
 const call=async(url,method,body)=>{
  let response;
  try{response=await request(url,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(remaining()),
   headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+token},...(body?{body:JSON.stringify(body)}:{})});}
  catch(error){if(error instanceof ColdStartError)throw error;throw new ColdStartError('A Google skálázási REST-kérése hálózati hibával vagy időtúllépéssel megszakadt.');}
  if(!response.ok)throw new ColdStartError(`A Google elutasította a skálázási REST-műveletet (HTTP ${Number.isInteger(response.status)?response.status:'ismeretlen'}).`);
  if(Number(response.headers.get('content-length')??0)>65536)throw new ColdStartError('A Google skálázási válasza meghaladta a megengedett méretet.');
  const reader=response.body?.getReader();
  if(!reader)throw new ColdStartError('A Google skálázási válasza üres vagy nem értelmezhető.');
  let bytes=0,text='',result;
  try{
   const decoder=new TextDecoder();
   while(true){
    remaining();const chunk=await reader.read();if(chunk.done)break;
    bytes+=chunk.value.byteLength;
    if(bytes>65536){await reader.cancel();throw new ColdStartError('A Google skálázási válasza meghaladta a megengedett méretet.');}
    text+=decoder.decode(chunk.value,{stream:true});
   }
   text+=decoder.decode();result=JSON.parse(text);
  }catch(error){if(error instanceof ColdStartError)throw error;throw new ColdStartError('A Google skálázási válasza hibás vagy az olvasása megszakadt.');}
  finally{reader.releaseLock();}
  if(!result||typeof result!=='object'||Array.isArray(result)||!operationPattern.test(result.name??'')
   ||result.done!==undefined&&typeof result.done!=='boolean')throw new ColdStartError('A Google másik célhoz tartozó vagy nem értelmezhető skálázási műveletet adott vissza.');
  return result;
 };
 const scaling=limitsOnly?limits:value==='0'?{scalingMode:'MANUAL',manualInstanceCount:0}:{scalingMode:'AUTOMATIC',manualInstanceCount:null,...limits};
 const mask=limitsOnly?'scaling.minInstanceCount,scaling.maxInstanceCount':'scaling.scalingMode,scaling.manualInstanceCount'+(value==='auto'?',scaling.minInstanceCount,scaling.maxInstanceCount':'');
 let operation=await call(`https://run.googleapis.com/v2/${service}?updateMask=${mask}`,'PATCH',{scaling});
 const operationName=operation.name;
 for(let poll=0;poll<30;poll++){
  remaining();
  if(operation.name!==operationName)throw new ColdStartError('A Google skálázási műveletének azonosítója váratlanul megváltozott.');
  if(operation.error){
   const code=operation.error.code;
   throw new ColdStartError(`A Google skálázási művelete hibával lezárult${Number.isInteger(code)&&code>=0&&code<=16?' (hibakód: '+code+')':''}.`);
  }
  if(operation.done===true)return {operationName,done:true};
  if(poll===29)break;
  await sleep(Math.min(2000,remaining()));
  operation=await call('https://run.googleapis.com/v2/'+operationName,'GET');
 }
 throw new ColdStartError('A skálázási művelet nem fejeződött be a korlátos várakozás alatt.');
}
const updateScaling=updateColdStartScaling;
export async function readColdStartLogs(input,filter,{execute:runner=execute,limit=500}={}){
 const config=fixedConfig(input);
 // --freshness is ignored with ASC ordering. Callers must supply an absolute, bounded window.
 if(!/timestamp>=/.test(filter)||!/timestamp<=/.test(filter)||![1,500].includes(limit))throw new ColdStartError('A naplólekérdezéshez rögzített kezdő és záró időpont kell.');
 const fields='timestamp,logName,resource,labels.instanceId,httpRequest.requestMethod,httpRequest.requestUrl,httpRequest.status,httpRequest.latency,textPayload,jsonPayload';
 const rows=JSON.parse(await gcloud(['logging','read',filter,'--project',config.projectId,'--limit='+limit,'--order=asc','--format=json('+fields+')','--quiet'],20000,runner));
 if(!Array.isArray(rows))throw new ColdStartError('A naplólekérdezés értékelhetetlen választ adott.');
 return rows;
}
const readLogs=readColdStartLogs;
function publicBodyPreview(value){
 return new TextDecoder().decode(Buffer.from(value,'utf8').subarray(0,2048),{stream:true});
}
function safeHttpResponse(value,expectedStatus){
 if(!value||!Number.isInteger(value.status)||value.status<100||value.status>599||value.status!==expectedStatus)return null;
 const result={status:value.status,headers:{}};
 for(const key of ['server','contentType']){
  const text=value.headers?.[key];if(typeof text==='string'&&/^[\x20-\x7e]{1,160}$/.test(text))result.headers[key]=text;
 }
 const trace=value.headers?.cloudTrace;
 if(typeof trace==='string'&&/^[a-f0-9]{32}(?:\/[0-9]{1,20})?(?:;o=[01])?$/.test(trace))result.headers.cloudTrace=trace;
 if(Number.isInteger(value.bodyBytes)&&value.bodyBytes>=0&&value.bodyBytes<=65536)result.bodyBytes=value.bodyBytes;
 if(typeof value.bodyPreview==='string')result.bodyPreview=publicBodyPreview(value.bodyPreview);
 return result;
}
/** Capture only the unauthenticated public health response from the one measured request. */
export async function fetchColdStartResponse(url,{signal,fetch:fetcher=fetch}={}){
 let target;try{target=new URL(url);}catch{throw new ColdStartError('A készenléti mérés címe nem értelmezhető.');}
 if(target.origin!=='https://otthonra-api-dev-120611818277.europe-west1.run.app'||target.pathname!=='/api/health'||target.username||target.password)
  throw new ColdStartError('Kizárólag a rögzített teszt API publikus készenléti válasza rögzíthető.');
 const response=await fetcher(url,{method:'GET',redirect:'error',cache:'no-store',headers:{Accept:'application/json'},signal:signal??AbortSignal.timeout(55000)});
 if(Number(response.headers.get('content-length')??0)>65536)throw new ColdStartError('A készenléti válasz túl nagy.');
 const chunks=[],reader=response.body?.getReader();let bytes=0;
 if(reader)try{
  while(true){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.byteLength;
   if(bytes>65536){await reader.cancel();throw new ColdStartError('A készenléti válasz túl nagy.');}
   chunks.push(Buffer.from(chunk.value));
  }
 }finally{reader.releaseLock();}
 const raw=Buffer.concat(chunks).toString('utf8');
 let parsed=null;try{parsed=JSON.parse(raw);}catch{}
 const responseInfo=safeHttpResponse({status:response.status,headers:{server:response.headers.get('server'),contentType:response.headers.get('content-type'),
  cloudTrace:response.headers.get('x-cloud-trace-context')},bodyBytes:bytes,bodyPreview:raw},response.status);
 return {status:response.status,health:{status:parsed?.status??null,deployment:parsed?.deployment??null},responseInfo};
}
const fetchResponse=fetchColdStartResponse;

const quote=value=>JSON.stringify(value);
function revisionFilter(config,revision){
 return `resource.type="cloud_run_revision" AND resource.labels.service_name=${quote(config.serviceName)} AND resource.labels.location=${quote(config.region)} AND resource.labels.revision_name=${quote(revision)}`;
}
function timeWindow(start,end){return `timestamp>=${quote(new Date(start).toISOString())} AND timestamp<=${quote(new Date(end).toISOString())}`;}
function measuredWindow(request,activation){
 const start=Date.parse(request?.startedAt),duration=request?.clientElapsedMs;
 if(!Number.isFinite(start)||!Number.isFinite(duration)||duration<0||duration>60000)
  throw new ColdStartError('Nincs teljes, érvényes mentett kérési időintervallum.');
 return timeWindow(activation?Math.min(start-5000,Date.parse(activation.startedAt)-250):start-5000,start+duration+60000);
}
function savedActivation(value,measurement){
 const runStart=Date.parse(measurement?.startedAt),requestStart=Date.parse(measurement?.request?.startedAt);
 const activated=Date.parse(value?.startedAt),duration=measurement?.request?.clientElapsedMs;
 // Bound restored-instance evidence even when a saved file backdates its run start.
 if(value?.source!=='before-automatic-scaling-restore'||!validDate(value.startedAt)||!validDate(measurement?.startedAt)
  ||!validDate(measurement?.request?.startedAt)||!Number.isFinite(duration)||duration<0||duration>60000
  ||activated<runStart||activated>requestStart||requestStart-activated>300000)return null;
 return {startedAt:value.startedAt,source:'before-automatic-scaling-restore'};
}
function recordFailure(report,error){
 report.failure=publicFailure(error);
 report.failureCategory=error?.category??'failed';
 if(Number.isInteger(error?.exitCode))report.failureExitCode=error.exitCode;
}
async function collectEvidence({config,report,logs,sleep,signal,onEvent}){
 const target=report.target,nonce=report.request.nonce;
 const common=revisionFilter(config,target.revisionName)+' AND '+measuredWindow(report.request,savedActivation(report.activation,report));
 const requestFilter=common+` AND log_id("run.googleapis.com/requests") AND httpRequest.requestUrl:${quote('otthonra_cold_probe='+nonce)}`;
 let requestRows=[],instanceRows=[];
 for(let attempt=0;attempt<16;attempt++){
  if(signal?.aborted)throw new ColdStartError('A naplólekérdezést megszakították. A mentett mérés megmaradt.');
  onEvent(attempt===0?'A mért kérés naplóit keressük a rögzített időintervallumban.':`Várunk a naplók beérkezésére (${attempt+1}/16).`);
  requestRows=await logs(config,requestFilter);
  const requestRow=requestRows.find(row=>matchingRequest(row,target,nonce)),instanceId=requestRow?.labels?.instanceId;
  if(typeof instanceId==='string'&&/^[A-Za-z0-9_-]{8,256}$/.test(instanceId)){
   // Exclude unrelated SQL/HTTP/application logs before transferring any payload.
   const events='(log_id("run.googleapis.com/varlog/system") OR labels.container_name="cloud-sql-proxy" OR jsonPayload.diagnostic="otthonra-startup-v1" OR textPayload:"otthonra-startup-v1")';
   instanceRows=await logs(config,common+` AND labels.instanceId=${quote(instanceId)} AND ${events}`);
   report.evidence=analyzeColdStartEvidence({target,nonce,requestRows,instanceRows,measurement:report});
   if(report.evidence.coldConfirmed||report.evidence.forcedFreshStartupConfirmed)break;
  }
  if(attempt<15)await sleep(2000);
 }
 report.evidence??=analyzeColdStartEvidence({target,nonce,requestRows,instanceRows,measurement:report});
 report.coldConfirmed=report.evidence.coldConfirmed;report.forcedFreshStartupConfirmed=report.evidence.forcedFreshStartupConfirmed;report.completed=true;
}
function belongsTo(row,target){
 const labels=row.resource?.labels??{};
 return row.resource?.type==='cloud_run_revision'&&labels.service_name===target.serviceName&&labels.location===target.region&&labels.revision_name===target.revisionName;
}
function matchingRequest(row,target,nonce){
 if(!belongsTo(row,target)||!row.httpRequest||!validDate(row.timestamp)||!/run\.googleapis\.com(?:%2F|\/)requests$/.test(row.logName??''))return false;
 try{const url=new URL(row.httpRequest.requestUrl);return url.origin===target.origin&&url.pathname==='/api/health'&&url.searchParams.get('otthonra_cold_probe')===nonce&&row.httpRequest.requestMethod==='GET';}catch{return false;}
}

/** Whitelist diagnostic fields; raw SQL, exception messages, headers, IPs and account identities never enter reports. */
export function sanitizeStartupDiagnostic(row){
 let value=row.jsonPayload;
 if(value?.diagnostic!==DIAGNOSTIC&&typeof row.textPayload==='string'&&row.textPayload.trimStart().startsWith('{')){
  try{value=JSON.parse(row.textPayload);}catch{return null;}
 }
 if(value?.diagnostic!==DIAGNOSTIC||!/^[a-f0-9]{32}$/.test(value.runId??'')
  ||!/^[a-z][a-z0-9._-]{0,79}$/.test(value.phase??'')||!['start','end','failed','mark'].includes(value.event)||!validDate(row.timestamp))return null;
 const result={timestamp:row.timestamp,runId:value.runId,phase:value.phase,event:value.event};
 for(const key of ['elapsedMs','durationMs','cpuDurationMs','cpuTotalMs','memoryWorkingSetBytes','managedMemoryBytes','allocatedBytes','gen0Collections','gen1Collections','gen2Collections']){
  if(value[key]===null)result[key]=null;
  else if(Number.isFinite(value[key])&&value[key]>=0&&value[key]<=Number.MAX_SAFE_INTEGER)result[key]=value[key];
 }
 if(typeof value.errorType==='string'&&/^[A-Za-z0-9_.+`]{1,160}$/.test(value.errorType))result.errorType=value.errorType;
 return result;
}

export function sanitizeStartupSystemEvent(row){
 if(!validDate(row.timestamp))return null;
 const system=/run\.googleapis\.com(?:%2F|\/)varlog(?:%2F|\/)system$/.test(row.logName??'');
 const stdout=/run\.googleapis\.com(?:%2F|\/)stdout$/.test(row.logName??'');
 const message=row.textPayload??row.jsonPayload?.message;
 if(typeof message!=='string'||(!system&&!stdout))return null;
 let event=null,attempts;
 if(system&&/^Starting new instance\. Reason: AUTOSCALING\b/.test(message))event='instance.autoscaling-start';
 else if(system){
  const probe=/^STARTUP HTTP probe succeeded after ([0-9]+) attempts for container "(cloud-sql-proxy|api)"/.exec(message);
  if(probe){event=probe[2]==='cloud-sql-proxy'?'sql-proxy.startup-probe-ready':'api.startup-probe-ready';attempts=Number(probe[1]);}
 }else if(message==='Authorizing with Application Default Credentials')event='sql-proxy.credentials';
 else if(/^\[ingatlan-513620:europe-west1:otthonra-mysql-dev\] Listening on 127\.0\.0\.1:3306$/.test(message))event='sql-proxy.listening';
 else if(message==='The proxy has started successfully and is ready for new connections!')event='sql-proxy.ready';
 else if(message==='Starting health check server at 0.0.0.0:9090')event='sql-proxy.health-server';
 return event?{timestamp:row.timestamp,event,...(attempts?{attempts}:{})}:null;
}

export function analyzeColdStartEvidence({target,nonce,requestRows,instanceRows,measurement}){
 const requests=requestRows.filter(row=>matchingRequest(row,target,nonce));
 const request=requests.length===1?requests[0]:null;
 const instanceId=request?.labels?.instanceId;
 const validInstance=typeof instanceId==='string'&&/^[A-Za-z0-9_-]{8,256}$/.test(instanceId);
 const rows=validInstance?instanceRows.filter(row=>belongsTo(row,target)&&row.labels?.instanceId===instanceId&&validDate(row.timestamp)):[];
 const diagnostics=rows.map(sanitizeStartupDiagnostic).filter(Boolean).sort((a,b)=>a.timestamp.localeCompare(b.timestamp));
 const systemEvents=rows.map(sanitizeStartupSystemEvent).filter(Boolean).sort((a,b)=>a.timestamp.localeCompare(b.timestamp));
 const system=rows.filter(row=>/run\.googleapis\.com(?:%2F|\/)varlog(?:%2F|\/)system$/.test(row.logName??'')&&typeof row.textPayload==='string'&&/^Starting new instance\. Reason: AUTOSCALING\b/.test(row.textPayload));
 const requestStart=request?Date.parse(request.timestamp):null;
 const durationMatch=/^([0-9]+(?:\.[0-9]+)?)s$/.exec(request?.httpRequest?.latency??'');
 const serverLatencyMs=durationMatch?Number(durationMatch[1])*1000:null;
 const end=requestStart!==null&&serverLatencyMs!==null?requestStart+serverLatencyMs:null;
 const newInstance=system.find(row=>Date.parse(row.timestamp)>=requestStart-250&&end!==null&&Date.parse(row.timestamp)<=end);
 const runIds=[...new Set(diagnostics.map(row=>row.runId))];
 const runId=runIds.length===1?runIds[0]:null;
 const main=diagnostics.find(row=>row.phase==='process.main-enter'&&row.event==='mark'&&row.runId===runId);
 const started=diagnostics.find(row=>row.phase==='host.started'&&row.event==='mark'&&row.runId===runId);
 const marksWithin=main&&started&&Date.parse(main.timestamp)>=requestStart-250&&end!==null
  &&Date.parse(main.timestamp)<=end&&Date.parse(started.timestamp)>=requestStart&&Date.parse(started.timestamp)>=Date.parse(main.timestamp)&&Date.parse(started.timestamp)<=end+1000;
 const coldConfirmed=!!(request&&newInstance&&runId&&marksWithin);
 // Restoring automatic scaling can itself start a new instance before the GET.
 // Keep the original request-cold proof unchanged; this is a separate proof,
 // anchored to a checkpoint written by the runner before that restoration.
 const activation=savedActivation(measurement?.activation,measurement);
 const clientStart=Date.parse(measurement?.request?.startedAt),clientDuration=measurement?.request?.clientElapsedMs;
 const validClient=validDate(measurement?.request?.startedAt)&&Number.isFinite(clientDuration)&&clientDuration>=0&&clientDuration<=60000;
 const clientEnd=validClient?clientStart+clientDuration:null;
 const observedInstance=system.length===1?system[0]:null;
 const apiReadyRows=systemEvents.filter(row=>row.event==='api.startup-probe-ready');
 const apiReady=apiReadyRows.length===1?apiReadyRows[0]:null;
 const mainRows=diagnostics.filter(row=>row.phase==='process.main-enter'&&row.event==='mark'&&row.runId===runId);
 const hostRows=diagnostics.filter(row=>row.phase==='host.started'&&row.event==='mark'&&row.runId===runId);
 const instanceTime=observedInstance?Date.parse(observedInstance.timestamp):null;
 const readyTime=apiReady?Date.parse(apiReady.timestamp):null;
 const mainTime=main?Date.parse(main.timestamp):null,hostTime=started?Date.parse(started.timestamp):null;
 const orderedStartup=!!(observedInstance&&runId&&mainRows.length===1&&hostRows.length===1&&apiReady
  &&instanceTime<=mainTime&&mainTime<=hostTime&&hostTime<=readyTime+250&&instanceTime<=readyTime);
 const proxyWithin=orderedStartup&&['sql-proxy.ready','sql-proxy.startup-probe-ready'].every(event=>systemEvents.some(row=>
  row.event===event&&Date.parse(row.timestamp)>=instanceTime&&Date.parse(row.timestamp)<=mainTime+250));
 const correlatedClient=!!(validClient&&request&&request.httpRequest.status===200&&measurement?.request?.status===200
  &&measurement?.request?.ready===true&&requestStart>=clientStart-250&&requestStart<=clientEnd+250);
 const observedStartup=!!(orderedStartup&&proxyWithin&&correlatedClient&&readyTime<=clientEnd+250);
 const forcedFreshStartupConfirmed=!!(activation&&observedStartup&&instanceTime>=Date.parse(activation.startedAt)-250);
 const startupProof={kind:coldConfirmed?'request-cold-start':forcedFreshStartupConfirmed?'forced-fresh-start':'unproven',
  activationStartedAt:activation?.startedAt??null,instanceStartedAt:observedInstance?.timestamp??null,apiReadyAt:apiReady?.timestamp??null,
  totalStartupMs:observedStartup?Math.round((preciseTimestampMs(apiReady.timestamp)-preciseTimestampMs(observedInstance.timestamp))*1000)/1000:null,
  requestWaitMs:validClient?clientDuration:null,
  requestCoversStartup:!!(coldConfirmed||observedStartup&&clientStart<=instanceTime+250)};
 return {coldConfirmed,forcedFreshStartupConfirmed,startupProof,requestTimestamp:request?.timestamp??null,serverLatencyMs,
  serverStatus:request?.httpRequest?.status??null,instanceId:validInstance?instanceId:null,newInstanceAt:newInstance?.timestamp??null,
  runIds,diagnostics,systemEvents,proofClockToleranceMs:250,
  reason:coldConfirmed?'A mért kéréshez tartozó új példány és teljes indulási jelölősor igazolt.':forcedFreshStartupConfirmed
   ?'A kézi aktiválás időablakában új példány teljes indulása igazolt. A teljes indulás idejét és a kliensoldali HTTP-kérés idejét külön mérjük.'
   :observedStartup?'Az új példány indulása látható, de a kézi aktiválás mentett időbélyege nélkül az aktiváláshoz nem igazolható. A kérés nem mérte a teljes hidegindítást.'
   :'A hidegindítás nem igazolt: a kérés, az új példány és a diagnosztikai jelölők nem kapcsolhatók össze teljes bizonyossággal.'};
}

export function coldStartSucceeded(report){
 return !!(report?.completed&&!report.failure&&!report.restore?.failure&&(report.coldConfirmed||report.forcedFreshStartupConfirmed)
  &&report.request?.ready&&['automatic','revisionUnchanged','trafficUnchanged','minInstancesUnchanged','maxInstancesUnchanged','controlPlaneReady'].every(key=>report.restore?.[key]===true));
}

export function coldStartMarkdown(report){
 const lines=['# Otthonra Cloud Run hidegindítási diagnosztika','',`Eredmény: **${report.coldConfirmed?'IGAZOLT HIDEGINDÍTÁS (a kérés az indulás kezdetétől jelen volt)':report.forcedFreshStartupConfirmed?'IGAZOLT ÚJ PÉLDÁNYINDULÁS (a HTTP-idő külön mérés)':'NEM IGAZOLT / HIÁNYOS MÉRÉS'}**`,
  '',`Projekt: \`${report.target?.projectId??'ismeretlen'}\`; szolgáltatás: \`${report.target?.serviceName??'ismeretlen'}\`; revízió: \`${report.target?.revisionName??'ismeretlen'}\`.`,
  '', 'A mérés közvetlenül a Cloud Run szolgáltatási címet használja. A Firebase Hostinghoz rögzített, esetleg eltérő revízió és a böngésző 20 másodperces időhatára nem része ennek a kérésnek.',
  '',`Kérés HTTP-állapota: ${report.request?.status??'nincs válasz'}; kliensoldali teljes idő: ${report.request?.clientElapsedMs??'ismeretlen'} ms; Cloud Run által mért idő: ${report.evidence?.serverLatencyMs??'ismeretlen'} ms.`,
  '',`Teljes új példányindulás (platformindítástól az API startup probe sikeréig): ${report.evidence?.startupProof?.totalStartupMs??'nem igazolható'} ms. A kliensoldali kérés várakozása ettől külön mérés; a Cloud Run kérésnaplójának késleltetése önmagában nem az indulási idő.`,
  '',`Automatikus skálázás visszaállítva: **${report.restore?.automatic===true?'igen':'NEM IGAZOLT'}**. Revízió változatlan: ${report.restore?.revisionUnchanged===true?'igen':'nem igazolt'}; forgalmi útvonalak/címkék változatlanok: ${report.restore?.trafficUnchanged===true?'igen':'nem igazolt'}.`,
  '', '## Platform és SQL proxy','', '| Időpont (UTC) | Esemény |','| --- | --- |'];
 if(report.collection?.readOnly)lines.splice(7,0,'Ez a jelentés a korábbi mérés naplóinak utólagos, csak olvasó összegyűjtésével készült. Új HTTP-kérést nem küldtünk, a skálázást nem módosítottuk és annak jelenlegi állapotát nem ellenőriztük újra.','');
 for(const row of report.evidence?.systemEvents??[])lines.push(`| ${row.timestamp} | ${row.event}${row.attempts?' ('+row.attempts+' próbálkozás)':''} |`);
 lines.push('', '## API indulási fázisok','', '| Fázis | Esemény | Folyamat kezdete óta | Fázis időtartama | CPU-idő | Kezelt memória |','| --- | --- | ---: | ---: | ---: | ---: |');
 for(const row of report.evidence?.diagnostics??[])lines.push(`| ${row.phase} | ${row.event} | ${row.elapsedMs??'—'} ms | ${row.durationMs??'—'} ms | ${row.cpuDurationMs??'—'} ms | ${row.managedMemoryBytes==null?'—':(row.managedMemoryBytes/1048576).toFixed(1)+' MiB'} |`);
 lines.push('', report.evidence?.reason??'Nincs összekapcsolható naplóeredmény.','',
  'A nullára állított skálázási beállítás és a várakozás önmagában nem bizonyítja, hogy minden korábbi példány megszűnt. A fenti minősítés a tényleges kéréshez kapcsolt új példány naplóira épül; a kézi aktiválás igazolásához a visszaállítás előtt mentett időbélyeg is szükséges. Más, csak címkézett revíziók tovább futhatnak, de ezt a közvetlen szolgáltatási kérést a rögzített 100%-os célrevízió kapja.');
 lines.push('', 'A beágyazott fázisok ideje átfed: ezeket nem szabad összeadni. A CPU-idő az egész API-folyamat változása, nem kizárólag az adott feladaté. A kumulatív allokáció nem egyidejű RAM-használat. A process.main-enter előtti platform/proxy/végrehajtókörnyezet-idő csak a külön rendszereseményekből látszik.');
 if(report.failure)lines.push('',`**A mérés megszakadt:** ${report.failure}`);
 if(report.request?.httpResponse)lines.push('',`A publikus HTTP-válasz állapota: ${report.request.httpResponse.status}; mérete: ${report.request.httpResponse.bodyBytes??'ismeretlen'} bájt. A kiválasztott fejlécek és a legfeljebb 2 KiB-os válaszrészlet a JSON-jelentésben szerepel.`);
 if(report.restore?.failure)lines.push('', '**A visszaállítás nem igazolt. Ellenőrizd a szolgáltatást, majd szükség esetén állítsd vissza az automatikus skálázást a dokumentált paranccsal.**');
 return lines.join('\n')+'\n';
}

async function saveReport(report,snapshot){
 const output=resolve('.local/gcp/cold-start');await mkdir(output,{recursive:true,mode:0o700});
 await writeFile(resolve(output,'snapshot.json'),JSON.stringify(snapshot,null,2)+'\n',{mode:0o600});
 await writeFile(resolve(output,'report.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});
 await writeFile(resolve(output,'report.md'),coldStartMarkdown(report),{mode:0o600});
}

/** Recover only the existing measurement. Never scales, deploys, or sends another HTTP request. */
export async function collectSavedColdStart({config:input,report:saved,snapshot:previousSnapshot,readLogs:logs=readLogs,
 sleep=delay,now=()=>new Date(),writeReport=saveReport,signal,onEvent=()=>{}}){
 const config=fixedConfig(input),source=saved?.target,previous=previousSnapshot?.target;
 const origin=`https://${config.serviceName}-${config.projectNumber}.${config.region}.run.app`;
 const required={projectId:config.projectId,projectNumber:config.projectNumber,region:config.region,serviceName:config.serviceName,origin};
 if(saved?.schemaVersion!==1||Object.entries(required).some(([key,value])=>source?.[key]!==value||previous?.[key]!==value)
  ||!safeRevision(source?.revisionName)||previous.revisionName!==source.revisionName
  ||!/^[a-f0-9]{24}$/.test(saved?.request?.nonce??'')||!validDate(saved?.request?.startedAt)
  ||!validDate(saved?.startedAt)||!validDate(previousSnapshot?.capturedAt))
  throw new ColdStartError('A mentett mérés vagy a pillanatkép nem érvényes, illetve nem ehhez a tesztszolgáltatáshoz tartozik.');
 measuredWindow(saved.request);
 // The saved file is untrusted input too: retain only the technical fields needed for collection.
 const target=savedTargetMetadata(required,source);
 const snapshot={capturedAt:previousSnapshot.capturedAt,target:savedTargetMetadata(required,previous)};
 const originalControl=savedControlMetadata(config,previousSnapshot.controlPlane);if(originalControl)snapshot.controlPlane=originalControl;
 const originalSnapshotRunner=savedRunnerInfo(previousSnapshot.runner);if(originalSnapshotRunner)snapshot.runner=originalSnapshotRunner;
 const request={nonce:saved.request.nonce,startedAt:saved.request.startedAt,
  status:Number.isInteger(saved.request.status)&&saved.request.status>=100&&saved.request.status<=599?saved.request.status:null,
  ready:saved.request.ready===true,clientElapsedMs:saved.request.clientElapsedMs};
 if(saved.request.error)request.error='A mért készenléti kérés hibázott vagy elérte az 55 másodperces határt.';
 const originalHttp=safeHttpResponse(saved.request.httpResponse,request.status);if(originalHttp)request.httpResponse=originalHttp;
 const restore=Object.fromEntries(['automatic','revisionUnchanged','trafficUnchanged','minInstancesUnchanged','maxInstancesUnchanged'].map(key=>[key,saved.restore?.[key]===true]));
 if(typeof saved.restore?.controlPlaneReady==='boolean')restore.controlPlaneReady=saved.restore.controlPlaneReady;
 for(const key of ['before','after','afterModeSwitch']){const state=savedControlMetadata(config,saved.restore?.[key]);if(state)restore[key]=state;}
 if(typeof saved.restore?.limitsRepairAttempted==='boolean')restore.limitsRepairAttempted=saved.restore.limitsRepairAttempted;
 if(saved.restore?.failure)restore.failure='Az automatikus skálázás visszaállítása vagy annak ellenőrzése nem sikerült.';
 const categories=new Set(['timeout','output_limit','permission','authentication','syntax','network','failed','quota','not_found']);
 const category=value=>categories.has(value)?value:'failed';
 const previousFailures=(Array.isArray(saved.previousFailures)?saved.previousFailures:[]).slice(-15).map(item=>({category:category(item?.category)}));
 if(saved.failure)previousFailures.push({category:category(saved.failureCategory)});
 const report={schemaVersion:1,startedAt:saved.startedAt,target,completed:false,coldConfirmed:false,forcedFreshStartupConfirmed:false,request,restore,previousFailures,
  collection:{startedAt:now().toISOString(),readOnly:true,runner:coldStartRunnerInfo()}};
 const originalRunner=savedRunnerInfo(saved.runner);if(originalRunner)report.runner=originalRunner;
 const activation=originalRunner?.runnerVersion==='20261129-forced-startup-proof-v3'?savedActivation(saved.activation,report):null;
 if(activation)report.activation=activation;
 const zero=savedControlMetadata(config,saved.transitionZero);if(zero)report.transitionZero=zero;
 try{
  onEvent('Csak a korábban mért kérés naplóit kérjük le. Az API-t és a skálázást nem módosítjuk.');
  await collectEvidence({config,report,logs,sleep,signal,onEvent});return report;
 }catch(error){recordFailure(report,error);throw error;}
 finally{report.finishedAt=now().toISOString();report.collection.finishedAt=report.finishedAt;await writeReport(report,snapshot);}
}

export async function runColdStart({config:input,describeService:describe=describeService,updateScaling:update=updateScaling,readLogs:logs=readLogs,
 fetchResponse:request=fetchResponse,sleep=delay,now=()=>new Date(),monotonic=()=>performance.now(),writeReport=saveReport,signal,onEvent=()=>{}}){
 const config=fixedConfig(input),service=await describe(config),target=inspectColdStartTarget(config,service),before=inspectColdStartMetadata(config,service);
 if(!before.reconciled)throw new ColdStartError('A szolgáltatás legutóbbi konfigurációja még nem igazoltan kész. Előbb futtasd a csak olvasó --inspect ellenőrzést.');
 const restoreLimits=Object.freeze({serviceMinInstances:before.serviceMinInstances,serviceMaxInstances:before.serviceMaxInstances});
 normalizedRestoreLimits(restoreLimits);
 const snapshot={capturedAt:now().toISOString(),target,controlPlane:before,runner:coldStartRunnerInfo()};
 const nonce=randomBytes(12).toString('hex');
 const report={schemaVersion:1,startedAt:now().toISOString(),target,runner:coldStartRunnerInfo(),completed:false,coldConfirmed:false,forcedFreshStartupConfirmed:false,request:{nonce},restore:{automatic:false,revisionUnchanged:false,trafficUnchanged:false,controlPlaneReady:false,before}};
 let mutated=false,restoreCommandNeeded=false,limitsRepairAttempted=false,afterModeSwitch=null,limitsRepairFailure=null;
 const interrupted=()=>{if(signal?.aborted)throw new ColdStartError('A mérés megszakítását kérték; az automatikus skálázást visszaállítjuk.');};
 const stable=async()=>{const observed=await describe(config);report.transitionZero=inspectColdStartMetadata(config,observed);const current=describeTarget(config,observed);if(current.revisionName!==target.revisionName||current.trafficSignature!==target.trafficSignature)
  throw new ColdStartError('A revízió vagy a forgalmi útvonal mérés közben megváltozott; az eredmény nem használható.');return current;};
 const captureRestore=after=>{
  const afterMetadata=ownedMetadata(config,after),control=inspectColdStartMetadata(config,after);
  report.restore={automatic:(afterMetadata.annotations?.['run.googleapis.com/scalingMode']??'automatic')==='automatic',
   revisionUnchanged:after.status?.latestReadyRevisionName===target.revisionName&&after.status?.latestCreatedRevisionName===target.revisionName,
   trafficUnchanged:routeSignature(after)===target.trafficSignature,
   minInstancesUnchanged:Number(afterMetadata.annotations?.['run.googleapis.com/minScale']??0)===0&&Number(after.spec?.template?.metadata?.annotations?.['autoscaling.knative.dev/minScale']??0)===0,
   maxInstancesUnchanged:control.limitsValid&&control.serviceMaxInstances===before.serviceMaxInstances&&control.revisionMaxInstances===before.revisionMaxInstances,
   controlPlaneReady:control.reconciled,before,after:control,limitsRepairAttempted,...(afterModeSwitch?{afterModeSwitch}:{})};
 };
 const restore=async()=>{
  let lastError;
  for(let attempt=0;attempt<3;attempt++){
   try{const current=await describe(config),metadata=ownedMetadata(config,current);
    if(restoreCommandNeeded||(metadata.annotations?.['run.googleapis.com/scalingMode']??'automatic')!=='automatic')await update(config,'auto',{restoreLimits});
    const restored=await describe(config);captureRestore(restored);
    if(!report.restore.automatic)throw new ColdStartError('Az automatikus skálázás visszaállítása nem igazolt.');
    restoreCommandNeeded=false;
    const control=report.restore.after;
    const revisionBoundsSame=control.revisionMinInstances===before.revisionMinInstances&&control.revisionMaxInstances===before.revisionMaxInstances;
    const serviceBoundsSame=Number(control.serviceMinInstances??0)===Number(before.serviceMinInstances??0)&&control.serviceMaxInstances===before.serviceMaxInstances;
    if(!afterModeSwitch){afterModeSwitch=control;report.restore.afterModeSwitch=control;}
    if(!limitsRepairAttempted&&report.restore.revisionUnchanged&&report.restore.trafficUnchanged&&revisionBoundsSame&&control.limitsValid&&!serviceBoundsSame){
     limitsRepairAttempted=true;report.restore.limitsRepairAttempted=true;
     try{await update(config,'auto',{restoreLimits,limitsOnly:true});}
     catch(error){limitsRepairFailure=error;throw error;}
     captureRestore(await describe(config));
    }
    if(limitsRepairFailure)throw limitsRepairFailure;
    return;
   }catch(error){
    lastError=error;
    if(limitsRepairFailure){report.restore.failure='A skálázási korlátok egyszeri visszaállítása hibázott; új mért kérést nem küldünk.';throw error;}
    if(attempt<2)await sleep(2000);
   }
  }
  report.restore={automatic:false,revisionUnchanged:false,trafficUnchanged:false,minInstancesUnchanged:false,maxInstancesUnchanged:false,controlPlaneReady:false,
   before,...(report.restore.after?{after:report.restore.after}:{}),limitsRepairAttempted,...(afterModeSwitch?{afterModeSwitch}:{}),
   failure:'Az automatikus skálázás visszaállítása vagy annak ellenőrzése nem sikerült.'};throw lastError;
 };
 const waitForControlPlane=async()=>{
  for(let attempt=0;attempt<12;attempt++){
   interrupted();
   if(!report.restore.automatic||!report.restore.revisionUnchanged||!report.restore.trafficUnchanged||!report.restore.minInstancesUnchanged||!report.restore.maxInstancesUnchanged)
    throw new ColdStartError('A visszaállított skálázás, példányszámkorlát, revízió vagy forgalmi útvonal eltér az eredetitől. Nem küldtünk mért HTTP-kérést; ellenőrizd a --inspect jelentést.');
   if(report.restore.controlPlaneReady)return;
   const state=report.restore.after;
   if(state?.generation!==null&&state?.generation===state?.observedGeneration&&state?.readyStatus==='False')
    throw new ColdStartError('A Google Cloud vezérlősíkja a módosítást feldolgozta, de a szolgáltatás Ready állapota False. Nem küldtünk mért HTTP-kérést.');
   if(attempt===11)throw new ColdStartError('A szolgáltatás vezérlősíkjának készültsége nem igazolt a korlátos várakozás végéig. Nem küldtünk mért HTTP-kérést.');
   onEvent(`A konfiguráció feldolgozására várunk (${attempt+1}/12); nem küldünk API-kérést.`);
   await sleep(2000);captureRestore(await describe(config));
  }
 };
 try{
  interrupted();await writeReport(report,snapshot);
  onEvent('A naplólekérés elérhetőségét ellenőrizzük; a szolgáltatás még változatlan.');
  const checkTime=now().getTime();await logs(config,revisionFilter(config,target.revisionName)+' AND '+timeWindow(checkTime-60000,checkTime),{limit:1});
  interrupted();onEvent('A cél és a naplólekérés ellenőrizve. A tesztszolgáltatást rövid időre leállítjuk.');
  mutated=true;restoreCommandNeeded=true;await update(config,'0',{restoreLimits});
  const disabled=await stable();if(disabled.scalingMode!=='manual'||String(disabled.manualInstanceCount??'')!=='0')
   throw new ColdStartError('A szolgáltatás kézi, 0 példányos állapota nem igazolt.');
  onEvent('Kézi skálázás: 0. Tíz másodperc nyugalmi várakozás; ez még nem hidegindítási bizonyíték.');
  for(let index=0;index<10;index++){interrupted();await sleep(1000);}
  interrupted();report.activation={startedAt:now().toISOString(),source:'before-automatic-scaling-restore'};
  await writeReport(report,snapshot);await restore();await waitForControlPlane();interrupted();
  onEvent('Az automatikus skálázás visszaállt. Most küldjük az egyetlen mért készenléti kérést.');
  report.request.startedAt=now().toISOString();const start=monotonic();
  const requestSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(55000)]):AbortSignal.timeout(55000);
  try{const response=await request(`${target.origin}/api/health?otthonra_cold_probe=${nonce}`,{signal:requestSignal});
   report.request.status=response.status;report.request.ready=response.status===200&&response.health?.status==='ready'&&response.health?.deployment==='test';
   const info=safeHttpResponse(response.responseInfo,response.status);if(info)report.request.httpResponse=info;
  }catch{report.request.status=null;report.request.ready=false;report.request.error='A mért készenléti kérés hibázott vagy elérte az 55 másodperces határt.';}
  report.request.clientElapsedMs=Math.round((monotonic()-start)*1000)/1000;
  await writeReport(report,snapshot);interrupted();
  await collectEvidence({config,report,logs,sleep,signal,onEvent});return report;
 }catch(error){recordFailure(report,error);throw error;}
 finally{
  if(mutated){try{await restore();}catch{report.failure??='A mérés után a normál skálázás visszaállítása nem igazolt.';}}
  report.finishedAt=now().toISOString();await writeReport(report,snapshot);
 }
}

export function parseColdStartArguments(args){
 let mode=null,configPath=fileURLToPath(new URL('../../.local/gcp/dev-config.json',import.meta.url));
 for(let index=0;index<args.length;index++){
  const value=args[index];
  if(value==='--config'){if(!args[index+1]||args[index+1].startsWith('--'))throw new ColdStartError('A --config után fájlnév kell.');configPath=args[++index];}
  else if(value==='--run'||value==='--inspect'||value==='--collect'){if(mode)throw new ColdStartError('Válassz egy módot: --inspect, --run vagy --collect.');mode=value.slice(2);}
  else throw new ColdStartError('Használat: node scripts/gcp/cold-start-dev.mjs [--config FILE] --inspect | --run | --collect');
 }
 if(!mode)throw new ColdStartError('A mód kötelező: --inspect ellenőriz, --collect a mentett mérés naplóit gyűjti, --run rövid időre leállítja a TESZT API-t.');
 return {mode,configPath};
}

async function main(){
 const args=parseColdStartArguments(process.argv.slice(2));let config;
 try{config=fixedConfig(await readDevConfig(args.configPath));}
 catch{throw new ColdStartError('A tesztkonfiguráció nem olvasható vagy érvénytelen. Ellenőrizd a .local/gcp/dev-config.json fájlt.');}
 if(args.mode==='inspect'){
  const state=inspectColdStartMetadata(config,await describeService(config));
  const output=resolve('.local/gcp/cold-start');await mkdir(output,{recursive:true,mode:0o700});
  await writeFile(resolve(output,'inspection.json'),JSON.stringify({schemaVersion:1,capturedAt:new Date().toISOString(),readOnly:true,runner:coldStartRunnerInfo(),controlPlane:state},null,2)+'\n',{mode:0o600});
  const show=value=>value===null?'nincs megadva':value;
  console.log(`Cél: ${state.serviceName}; revízió: ${state.revisionName??'nincs kész revízió'}; skálázás: ${state.scalingMode}; szolgáltatás min/max: ${show(state.serviceMinInstances)}/${show(state.serviceMaxInstances)}; revízió min/max: ${show(state.revisionMinInstances)}/${show(state.revisionMaxInstances)}; generáció: ${show(state.generation)}; feldolgozott: ${show(state.observedGeneration)}; Ready: ${state.readyStatus}.`);
  console.log('Állapotjelentés: .local/gcp/cold-start/inspection.json (a korábbi mérést nem írja felül).');
  console.log('Ez az ellenőrzés nem küldött API-kérést és nem módosított felhőbeállítást.');return;
 }
 const stop=new AbortController(),handlers=[];
 for(const name of ['SIGINT','SIGTERM','SIGHUP']){const handler=()=>stop.abort();handlers.push([name,handler]);process.once(name,handler);}
 try{
  const options={config,signal:stop.signal,onEvent:message=>console.log(message)};
  let report;
  if(args.mode==='collect'){
   let saved,snapshot;
   try{saved=JSON.parse(await readFile(resolve('.local/gcp/cold-start/report.json'),'utf8'));snapshot=JSON.parse(await readFile(resolve('.local/gcp/cold-start/snapshot.json'),'utf8'));}
   catch{throw new ColdStartError('Nem olvasható a .local/gcp/cold-start/report.json vagy snapshot.json. A --collect módhoz egy már elindított mérés mentése kell.');}
   report=await collectSavedColdStart({...options,report:saved,snapshot});
  }else report=await runColdStart(options);
  console.log(`Kérés: ${report.request.status??'nincs válasz'}; ${report.request.clientElapsedMs} ms. Kérés kezdetétől igazolt hidegindítás: ${report.coldConfirmed?'IGAZOLT':'NEM IGAZOLT'}. Kézi aktiváláskor új példány: ${report.forcedFreshStartupConfirmed?'IGAZOLT':'NEM IGAZOLT'}.`);
  if(report.evidence?.startupProof?.totalStartupMs!==null&&report.evidence?.startupProof?.totalStartupMs!==undefined)
   console.log(`Teljes példányindulás: ${report.evidence.startupProof.totalStartupMs} ms; a kliensoldali kérés ideje külön mérés.`);
  console.log('Jelentés: .local/gcp/cold-start/report.md és report.json');
  console.log('Megnyitás: cloudshell edit .local/gcp/cold-start/report.md');
  if(!coldStartSucceeded(report))process.exitCode=1;
 }finally{for(const [name,handler] of handlers)process.removeListener(name,handler);}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 main().catch(error=>{console.error(publicFailure(error));console.error('Ha a mérés már elindult, az addigi eredmény itt maradt: .local/gcp/cold-start/report.json');process.exitCode=1;});
}
