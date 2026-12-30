import assert from 'node:assert/strict';
import test from 'node:test';
import {copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {DEV_SES_EMAIL} from '../scripts/gcp/prepare-site.mjs';
import {MAX_TEST_EMAIL_WAIT_MS, TEST_EMAIL_ARM_TIMEOUT_MS, TEST_EMAIL_PROCESS_TIMEOUT_MS, mintTestEmailIdentityToken, runTestEmails, testEmailTarget, validateTestEmailTarget} from '../scripts/gcp/run-test-emails.mjs';

const config = {
  projectId:'ingatlan-513620', projectNumber:'123456789012', region:'europe-west1', serviceName:'otthonra-api-dev',
  registry:'otthonra-dev', sqlInstance:'otthonra-mysql-dev', connectionName:'ingatlan-513620:europe-west1:otthonra-mysql-dev',
  databaseName:'otthonra_dev', databaseUser:'otthonra_dev', mysqlSecret:'otthonra-mysql-dev', jwtSecret:'otthonra-jwt-dev',
  siteId:'otthonra-dev-123456789012', runtimeServiceAccount:'otthonra-runtime-dev@ingatlan-513620.iam.gserviceaccount.com',
  deployServiceAccount:'otthonra-deploy-dev@ingatlan-513620.iam.gserviceaccount.com',
  workloadIdentityProvider:'projects/123456789012/locations/global/workloadIdentityPools/otthonra-dev/providers/github',
  ...DEV_SES_EMAIL, emailEnabled:true, emailFromAddress:'noreply@lakaspiac.com', emailFromName:'lakáspiac.com',
  emailPublicOrigin:'https://otthonra-dev-123456789012.web.app', emailAllowedRecipients:['tester@lakaspiac.com'],
  emailDevRecipient:'tester@lakaspiac.com', emailTestScenarios:true
};
const deploymentId='otthonra-api-dev-dev-20270101120000-123', target=testEmailTarget(config,deploymentId);
const token='private.token.marker', start=Date.parse('2027-01-01T12:00:00.000Z'), dueAt=new Date(start+60000).toISOString();
const counts={notifications:6,sent:0,pending:6,suppressed:0,failed:0};
const receipt=(patch={})=>({deploymentId,dueAt,phase:'armed',armed:true,completed:false,counts:{...counts},...patch});
const completed=()=>receipt({phase:'completed',completed:true,counts:{...counts,sent:6,pending:0}});
const response=(value,status=200)=>({status,json:async()=>value});

test('one-off email target binds only the canonical TEST API, audience, serving revision and existing deployment account',()=>{
  assert.equal(target.audience,'https://otthonra-api-dev-123456789012.europe-west1.run.app');
  assert.deepEqual(validateTestEmailTarget(config,target),target);
  assert.doesNotMatch(JSON.stringify(target),/tester@|emailAllowedRecipients|emailFromAddress|Secret/);
  for(const patch of [{apiOrigin:'https://another.run.app'},{audience:'https://another.run.app'},
    {serviceAccountEmail:config.runtimeServiceAccount},{deploymentId:'production'},{recipient:'tester@lakaspiac.com'}])
    assert.throws(()=>validateTestEmailTarget(config,{...target,...patch}));
  assert.throws(()=>testEmailTarget({...config,emailTestScenarios:false},deploymentId),/explicit enabled deployment/);
});

test('Cloud Shell preflight uses explicit existing-SA impersonation and never logs identity-token output or raw errors',async()=>{
  const calls=[];
  assert.equal(await mintTestEmailIdentityToken(config,{execFileImpl:async(...args)=>{calls.push(args);return{stdout:token+'\n'};}}),token);
  assert.deepEqual(calls[0].slice(0,2),['gcloud',['auth','print-identity-token',
    '--impersonate-service-account='+config.deployServiceAccount,'--audiences='+target.audience,'--include-email','--quiet']]);
  assert.equal(calls[0][2].timeout,20000);
  for(const execFileImpl of [async()=>{throw new Error('private credential marker');},async()=>({stdout:'private credential marker'})])
    await assert.rejects(mintTestEmailIdentityToken(config,{execFileImpl}),error=>/supported GitHub TEST deployment workflow/.test(error.message)&&!error.message.includes('private credential'));
});

test('the verified deployment arms once, waits until the server due time plus five seconds, and processes the exact serving revision once',async()=>{
  let time=start;const calls=[],waits=[],logs=[],timeouts=[];
  const result=await runTestEmails({config,target,token,now:()=>time,timeoutSignal:milliseconds=>{timeouts.push(milliseconds);return AbortSignal.timeout(milliseconds);},wait:async delay=>{waits.push(delay);time+=delay;},log:line=>logs.push(line),fetchImpl:async(url,options)=>{
    calls.push({url:String(url),options});assert.equal(options.method,'POST');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer '+token);assert.deepEqual(JSON.parse(options.body),{deploymentId});return response(calls.length===1?receipt():completed());
  }});
  assert.equal(MAX_TEST_EMAIL_WAIT_MS,70000);assert.deepEqual(waits,[65000]);assert.equal(result.completed,true);assert.equal(TEST_EMAIL_ARM_TIMEOUT_MS,30000);assert.equal(TEST_EMAIL_PROCESS_TIMEOUT_MS,55000);assert.deepEqual(timeouts,[30000,55000]);
  assert.deepEqual(calls.map(call=>call.url),[target.apiOrigin+'/internal/test/email-scenarios/arm',target.apiOrigin+'/internal/test/email-scenarios/process']);
  assert.doesNotMatch(logs.join('\n'),/private\.token\.marker|tester@/);assert.match(logs.at(-1),/sent=6/);
});

test('completed arm retries are no-ops and an older acknowledged due time never starts another full waiting period',async()=>{
  let requests=0,waits=0;
  await runTestEmails({config,target,token,log(){},now:()=>start+120000,wait:async()=>{waits++;},fetchImpl:async()=>{requests++;return response(completed());}});
  assert.equal(requests,1);assert.equal(waits,0);
  requests=0;await runTestEmails({config,target,token,log(){},now:()=>start+120000,wait:async()=>{waits++;},fetchImpl:async()=>response(++requests===1?receipt():completed())});
  assert.equal(requests,2);assert.equal(waits,0);
});

test('wrong revision, unexpected due time, access denial and ambiguous mutations stop without retries or private response logging',async()=>{
  for(const mode of ['revision','due','denied','ambiguous','pending','changed-due','failed-counts']){
    let requests=0,waits=0;
    await assert.rejects(runTestEmails({config,target,token,log(){},now:()=>start,wait:async()=>{waits++;},fetchImpl:async()=>{
      requests++;
      if(mode==='ambiguous')throw new Error('private raw network error');
      if(mode==='denied')return response({secret:'private response'},403);
      if(requests===1)return response(receipt(mode==='revision'?{deploymentId:'another-revision'}:mode==='due'?{dueAt:new Date(start+3600000).toISOString()}:{}));
      return response(mode==='pending'?receipt({phase:'delivery-pending'}):mode==='changed-due'?{...completed(),dueAt:new Date(start+61000).toISOString()}:mode==='failed-counts'?{...completed(),counts:{...counts,sent:5,pending:0,failed:1}}:completed());
    }}),error=>!error.message.includes('private'));
    assert.equal(requests,['pending','changed-due','failed-counts'].includes(mode)?2:1);assert.equal(waits,['pending','changed-due','failed-counts'].includes(mode)?1:0);
  }
});

test('recorded workflow handoff contains only validated target metadata and exposes no mail configuration',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'otthonra-email-target-'));
  try{
    const configPath=join(directory,'config.json'),metadata=join(directory,'target.json'),outputs=join(directory,'outputs');
    await writeFile(configPath,JSON.stringify(config));
    const script=new URL('../scripts/gcp/run-test-emails.mjs',import.meta.url),record=spawnSync(process.execPath,[script.pathname,'--record',configPath,deploymentId,metadata],{encoding:'utf8',env:{...process.env,GITHUB_OUTPUT:outputs}});
    assert.equal(record.status,0,record.stderr);assert.deepEqual(JSON.parse(await readFile(metadata,'utf8')),target);assert.equal((await stat(metadata)).mode&0o777,0o600);
    assert.doesNotMatch(await readFile(outputs,'utf8'),/tester@|Secret|token|Bearer/);
    const run=spawnSync(process.execPath,[script.pathname,'--run',configPath,metadata],{encoding:'utf8',env:{...process.env,GITHUB_ACTIONS:'true',EMAIL_TEST_SCENARIOS_ID_TOKEN:''}});
    assert.notEqual(run.status,0);assert.match(run.stderr,/fresh Google service-account identity token/);assert.doesNotMatch(run.stderr,/tester@|private/);
  }finally{await rm(directory,{recursive:true,force:true});}
});

test('real CLI identity-token denial stops before image, initializer or API mutations without granting IAM rights',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'otthonra-email-auth-preflight-'));
  try{
    await mkdir(join(directory,'scripts/gcp'),{recursive:true});await mkdir(join(directory,'bin'));await mkdir(join(directory,'.local/gcp'),{recursive:true});
    for(const name of ['deploy-dev.sh','prepare-site.mjs','prepare-initializer.mjs','run-test-emails.mjs'])
      await copyFile(new URL('../scripts/gcp/'+name,import.meta.url),join(directory,'scripts/gcp',name));
    await writeFile(join(directory,'.local/gcp/dev-config.json'),JSON.stringify(config));
    const labels={app:'otthonra',environment:'dev','managed-by':'otthonra-bootstrap','cloud.googleapis.com/location':config.region};
    const service={metadata:{labels}},job={kind:'Job',metadata:{name:'otthonra-initialize-dev',namespace:config.projectNumber,labels},spec:{template:{spec:{template:{spec:{serviceAccountName:config.runtimeServiceAccount}}}}}};
    await writeFile(join(directory,'fixtures.json'),JSON.stringify({service,job}));
    await writeFile(join(directory,'bin/gcloud'),`#!/usr/bin/env node
const fs=require('node:fs'),args=process.argv.slice(2),fixtures=JSON.parse(fs.readFileSync('fixtures.json'));
fs.appendFileSync('calls.jsonl',JSON.stringify(args)+'\\n');
const command=args.slice(0,3).join(' ');
if(command==='secrets versions describe')console.log('ENABLED');
else if(command==='run services describe')console.log(JSON.stringify(fixtures.service));
else if(command==='run jobs describe')console.log(JSON.stringify(fixtures.job));
else if(command==='auth application-default print-access-token')process.exit(0);
else if(args.slice(0,2).join(' ')==='auth print-identity-token'){console.error('private-google-error-marker');process.exit(9);}
else process.exit(91);
`,{mode:0o700});
    const result=spawnSync('bash',['scripts/gcp/deploy-dev.sh','--test-emails','--image','europe-west1-docker.pkg.dev/ingatlan-513620/otthonra-dev/otthonra-api@sha256:'+'a'.repeat(64)],{cwd:directory,encoding:'utf8',timeout:15000,env:{...process.env,PATH:join(directory,'bin')+':'+process.env.PATH}});
    assert.notEqual(result.status,0);assert.match(result.stderr,/supported GitHub TEST deployment workflow/);assert.doesNotMatch(result.stdout+result.stderr,/private-google-error-marker/);
    const calls=(await readFile(join(directory,'calls.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);assert.equal(calls.filter(args=>args[0]==='auth'&&args[1]==='print-identity-token').length,1);assert.equal(calls.some(args=>args.some(value=>['replace','execute','build','add-iam-policy-binding'].includes(value))),false);
  }finally{await rm(directory,{recursive:true,force:true});}
});
