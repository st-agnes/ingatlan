import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile,mkdir} from 'node:fs/promises';
import {execFileSync,spawnSync} from 'node:child_process';
import {resolve,join} from 'node:path';
test('only disposable API CI jobs receive an independent masked, non-sending email capture key',async()=>{
 await mkdir('.local',{recursive:true});const root=await mkdtemp(resolve('.local/email-capture-test-'));
 try{
  const keys=[];
  for(const job of ['postal-street-integration','onboarding-integration','build-and-test','seed-importer']){
   const path=join(root,job);await writeFile(path,'');
   const output=execFileSync(process.execPath,['scripts/ci/setup-email-capture.mjs'],{encoding:'utf8',env:{...process.env,GITHUB_ACTIONS:'true',GITHUB_JOB:job,GITHUB_ENV:path}}),body=await readFile(path,'utf8'),key=body.match(/^Tests__EmailCaptureKey=([a-f0-9]{64})$/m)?.[1];
   assert.ok(key);keys.push(key);assert.equal(output,`::add-mask::${key}\n`);assert.match(body,/Deployment__Environment=test/);assert.match(body,/Tests__EnableEmailChecks=true/);assert.doesNotMatch(body,/AccessKeyId|SecretAccessKey/);
  }
  assert.equal(new Set(keys).size,4);
  for(const env of [{GITHUB_ACTIONS:'false',GITHUB_JOB:'build-and-test'},{GITHUB_ACTIONS:'true',GITHUB_JOB:'deploy'}]){
   const path=join(root,'denied');await writeFile(path,'unchanged');const result=spawnSync(process.execPath,['scripts/ci/setup-email-capture.mjs'],{env:{...process.env,...env,GITHUB_ENV:path},encoding:'utf8'});assert.notEqual(result.status,0);assert.equal(await readFile(path,'utf8'),'unchanged');assert.equal(result.stdout,'');
  }
 }finally{await rm(root,{recursive:true,force:true});}
});
