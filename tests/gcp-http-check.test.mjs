import assert from 'node:assert/strict';
import test from 'node:test';
import {writeFile} from 'node:fs/promises';
import {runHttpCheck} from '../scripts/gcp/http-check-dev.mjs';

const origin='https://otthonra-api-dev-120611818277.europe-west1.run.app';
const privateMarker='private-value-must-not-appear';
const trace='a'.repeat(32)+'/123;o=1';
const ready='{"status":"ready","deployment":"test"}';
function harness({nodeStatus=200,nodeBody=ready,nodeHeaders={},nodeError,curlStatus=200,curlBody=ready,curlHeaders,curlError,environment={}}={}){
 const calls=[];
 const options={environment,now:()=>new Date('2026-11-29T00:00:00.000Z'),monotonic:()=>0,
  fetch:async(url,request)=>{
   calls.push({client:'node',url:String(url),request});
   if(nodeError)throw nodeError;
   return new Response(nodeBody,{status:nodeStatus,headers:{'Content-Type':'application/json',Server:'Google Frontend','X-Cloud-Trace-Context':trace,...nodeHeaders}});
  },
  execute:async(file,args,settings)=>{
   calls.push({client:'curl',file,args,settings});assert.equal(file,'curl','the check cannot execute a Google Cloud control-plane command');
   const output=args.indexOf('--output'),headers=args.indexOf('--dump-header');
   assert.ok(output>=0&&headers>=0);
   await writeFile(args[output+1],curlBody);
   await writeFile(args[headers+1],curlHeaders??`HTTP/2 ${curlStatus}\r\nserver: Google Frontend\r\ncontent-type: application/json\r\nx-cloud-trace-context: ${trace}\r\n\r\n`);
   if(curlError)throw curlError;
   return {stdout:`${curlStatus}\t0.010\n`,stderr:''};
  }
 };
 return {calls,options};
}

test('HTTP inspection performs one sequential public GET per client against only the fixed test API',async()=>{
 const h=harness(),report=await runHttpCheck(h.options);
 assert.deepEqual(h.calls.map(call=>call.client),['node','curl']);
 assert.equal(report.node.status,200);assert.equal(report.curl.status,200);
 const node=h.calls[0],curl=h.calls[1];
 for(const url of [node.url,report.node.url,report.curl.url]){
  const parsed=new URL(url);assert.equal(parsed.origin,origin);assert.equal(parsed.pathname,'/api/health');assert.equal(parsed.username,'');assert.equal(parsed.password,'');
 }
 assert.equal(node.request.method,'GET');assert.equal(node.request.redirect,'error');assert.equal(node.request.cache,'no-store');
 assert.ok(node.request.signal instanceof AbortSignal);assert.equal(new Headers(node.request.headers).get('Authorization'),null);
 assert.ok(curl.args.includes(report.curl.url));
 assert.equal(curl.args[curl.args.indexOf('--write-out')+1],'%{http_code}\t%{time_total}\n');
 assert.ok(!curl.args.includes('--location')&&!curl.args.includes('-L'),'curl cannot follow a redirect to another host');
 assert.ok(!curl.args.includes('--data')&&!curl.args.includes('--upload-file')&&!curl.args.includes('--head'));
 assert.ok(curl.settings.timeout>0&&curl.settings.timeout<=60000);
 assert.equal(curl.settings.env,undefined,'existing proxy environment is inherited unchanged');
});

test('Node HTTP 500 and curl HTTP 200 are separately reported with their bounded public bodies',async()=>{
 const h=harness({nodeStatus:500,nodeBody:'Public upstream error page',curlStatus:200}),report=await runHttpCheck(h.options);
 assert.equal(report.node.status,500);assert.equal(report.curl.status,200);
 assert.match(report.node.bodyPreview,/Public upstream error page/);assert.equal(report.curl.bodyPreview,ready);
 assert.equal(report.node.headers.server,'Google Frontend');assert.equal(report.node.headers.contentType,'application/json');
 assert.equal(h.calls.length,2);
});

test('a Node connection failure still checks curl once and never publishes the raw exception or credentials',async()=>{
 const h=harness({nodeError:new Error(`Cannot connect https://user:${privateMarker}@proxy.invalid/`)}),report=await runHttpCheck(h.options);
 assert.equal(report.node.status,null);assert.ok(report.node.error);assert.equal(report.curl.status,200);
 assert.deepEqual(h.calls.map(call=>call.client),['node','curl']);assert.doesNotMatch(JSON.stringify(report),new RegExp(privateMarker));
 const curlFailure=Object.assign(new Error(privateMarker),{code:60,stderr:privateMarker,stdout:privateMarker});
 const failed=harness({curlError:curlFailure}),failedReport=await runHttpCheck(failed.options);
 assert.ok(failedReport.curl.error);assert.doesNotMatch(JSON.stringify(failedReport),new RegExp(privateMarker));
});

test('body limits, redirect handling and request deadlines remain bounded without retries',async()=>{
 const large=harness({nodeBody:'x'.repeat(65537)}),largeReport=await runHttpCheck(large.options);
 assert.equal(large.calls.length,2);assert.equal(largeReport.node.status,200);
 assert.equal(largeReport.node.error?.category,'body_limit');
 assert.ok(Buffer.byteLength(largeReport.node.bodyPreview??'')<=2048);
 const preview=harness({nodeBody:'á'.repeat(5000),curlBody:'á'.repeat(5000)}),previewReport=await runHttpCheck(preview.options);
 assert.ok(Buffer.byteLength(previewReport.node.bodyPreview)<=2048);assert.ok(Buffer.byteLength(previewReport.curl.bodyPreview)<=2048);
 const unicode=harness({nodeBody:'漢'.repeat(5000),curlBody:'漢'.repeat(5000)}),unicodeReport=await runHttpCheck(unicode.options);
 assert.ok(Buffer.byteLength(unicodeReport.node.bodyPreview)<=2048);assert.ok(Buffer.byteLength(unicodeReport.curl.bodyPreview)<=2048);
 const redirect=harness({nodeError:new TypeError(privateMarker),curlStatus:302,curlHeaders:'HTTP/2 302\r\nlocation: https://other.invalid/\r\n\r\n'}),redirectReport=await runHttpCheck(redirect.options);
 assert.equal(redirect.calls.length,2);assert.equal(redirectReport.curl.status,302);
 assert.equal(redirect.calls[0].request.redirect,'error');assert.doesNotMatch(JSON.stringify(redirectReport),new RegExp(privateMarker));
 const args=large.calls[1].args;
 assert.ok(Number(args[args.indexOf('--max-time')+1])>0&&Number(args[args.indexOf('--max-time')+1])<=55);
 assert.ok(Number(args[args.indexOf('--max-filesize')+1])<=65536);
});

test('proxy configuration is represented only by booleans and response headers use a strict safe whitelist',async()=>{
 const environment={HTTP_PROXY:`http://user:${privateMarker}@proxy.invalid:8080`,HTTPS_PROXY:'',https_proxy:`https://user:${privateMarker}@proxy.invalid`,ALL_PROXY:`socks5://${privateMarker}`,NO_PROXY:privateMarker,NODE_USE_ENV_PROXY:'1',NODE_OPTIONS:`--use-env-proxy --some-option=${privateMarker}`},before=structuredClone(environment);
 const h=harness({environment,nodeHeaders:{Authorization:privateMarker,'Set-Cookie':privateMarker,'X-Unrelated':privateMarker},curlHeaders:`HTTP/2 200\r\nserver: Google Frontend\r\ncontent-type: application/json\r\nset-cookie: ${privateMarker}\r\nauthorization: ${privateMarker}\r\nx-unrelated: ${privateMarker}\r\n\r\n`}),report=await runHttpCheck(h.options);
 assert.equal(report.proxyEnvironment.HTTP_PROXY,true);assert.equal(report.proxyEnvironment.HTTPS_PROXY,false);
 assert.equal(report.proxyEnvironment.https_proxy,true);
 assert.equal(report.proxyEnvironment.ALL_PROXY,true);assert.equal(report.proxyEnvironment.NO_PROXY,true);
 assert.equal(report.proxyEnvironment.NODE_USE_ENV_PROXY,true);assert.equal(report.proxyEnvironment.nodeOptionsUseEnvProxy,true);
 assert.ok(Object.values(report.proxyEnvironment).every(value=>typeof value==='boolean'));
 for(const client of [report.node,report.curl])assert.ok(Object.keys(client.headers).every(key=>['server','contentType','cloudTrace'].includes(key)));
 assert.doesNotMatch(JSON.stringify(report),new RegExp(privateMarker));assert.deepEqual(environment,before);
});

test('the read-only check accepts no arbitrary target and executes no deployment, authentication or scaling command',async()=>{
 const h=harness();
 const report=await runHttpCheck({...h.options,url:'https://other.invalid',projectId:'production-project',serviceName:'api-prod'});
 assert.equal(h.calls.length,2);assert.deepEqual(h.calls.filter(call=>call.file).map(call=>call.file),['curl']);
 assert.equal(new URL(report.node.url).origin,origin);assert.equal(new URL(report.curl.url).origin,origin);
 assert.ok(h.calls[1].args.every(arg=>!['gcloud','--noproxy','--proxy','--insecure','-k','--retry'].includes(arg)));
});
