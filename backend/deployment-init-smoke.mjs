/** Actual process/MySQL checks for deploy-once initialization; disposable GitHub CI only. */
import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {access, readFile} from 'node:fs/promises';
import {createConnection} from 'node:net';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),container=process.argv[2];
assert.equal(process.env.CI,'true','Use only with an isolated GitHub CI database.');
assert.ok(process.argv.length===3&&/^[a-f0-9]{12,64}$/.test(container??''),'Pass the disposable MySQL container ID.');
const connection=process.env.ConnectionStrings__MySql;
assert.match(connection??'',/^Server=127\.0\.0\.1;Port=3306;Database=otthonra_ci;User=otthonra;Password=ci-only-password(?:;.*)?$/,
 'The initialization smoke must never target a non-CI database.');
const dotnet=process.env.DOTNET_ROOT?resolve(process.env.DOTNET_ROOT,'dotnet'):'dotnet';
const dll=resolve(root,'backend/Otthonra.Api/bin/Release/net8.0/Otthonra.Api.dll');
await access(dll);
const catalog=JSON.parse(await readFile(resolve(root,'backend/Otthonra.Api/Data/test-fixtures.json'),'utf8'));
const image='sha256:'+'a'.repeat(64),otherImage='sha256:'+'b'.repeat(64);
const requestedAt=new Date(Date.now()-60000),timestamp=offset=>new Date(requestedAt.getTime()+offset).toISOString();
const readUser='otthonra_init_readonly_ci',readPassword='ci-only-deployment-read-password';
const children=new Set(),pause=milliseconds=>new Promise(done=>setTimeout(done,milliseconds));
let readUserCreated=false;

function query(sql,{admin=false}={}){
 return execFileSync('docker',['exec','--env',`MYSQL_PWD=${admin?'ci-only-root-password':'ci-only-password'}`,container,
  'mysql',`--user=${admin?'root':'otthonra'}`,'--default-character-set=utf8mb4','--batch','--skip-column-names',
  'otthonra_ci','--execute','SET SESSION group_concat_max_len=65536; '+sql],{encoding:'utf8',timeout:20000,maxBuffer:1024*1024}).trim();
}
function settings(id='ci-deployment-a',offset=0,extra={}){
 return {...process.env,ASPNETCORE_ENVIRONMENT:'Production',Deployment__Environment:'test',
  Database__InitializationMode:'deployment',Database__DeploymentId:id,Database__DeploymentImage:image,
  Database__DeploymentRequestedAt:timestamp(offset),Database__Initialize:'false',Database__SeedDemo:'false',
  Database__SeedTestFixtures:'true',Database__StartSqlProxy:'false',K_REVISION:id,
  Scheduler__Audience:'https://ci-api.example.invalid',Scheduler__ServiceAccountEmail:'refunds@example.iam.gserviceaccount.com',
  Geocoding__EnableTestGeocoder:'true',Credits__EnableDemoTopup:'true',
  ConnectionStrings__MySql:connection,Jwt__Key:'ci-only-deployment-initialization-signing-key-2026',...extra};
}
function launch(args,env){
 const child=spawn(dotnet,[dll,...args],{cwd:root,env,stdio:['ignore','pipe','pipe']});
 const processState={child,output:'',closed:false};children.add(processState);
 const capture=chunk=>{processState.output=(processState.output+chunk.toString('utf8')).slice(-131072);};
 child.stdout.on('data',capture);child.stderr.on('data',capture);
 processState.done=new Promise((done,reject)=>{
  child.once('error',reject);
  child.once('close',(code,signal)=>{processState.closed=true;children.delete(processState);done({code,signal});});
 });
 return processState;
}
async function bounded(promise,milliseconds,message){
 let timer;
 try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),milliseconds);})]);}
 finally{clearTimeout(timer);}
}
async function stop(processState){
 if(processState.closed)return;
 processState.child.kill('SIGTERM');
 try{await bounded(processState.done,10000,'API process did not stop.');}
 catch{processState.child.kill('SIGKILL');await bounded(processState.done,5000,'API process could not be killed.');}
}
async function listening(port){
 return new Promise(done=>{
  const socket=createConnection({host:'127.0.0.1',port});
  const finish=value=>{socket.destroy();done(value);};
  socket.once('connect',()=>finish(true));socket.once('error',()=>finish(false));socket.setTimeout(150,()=>finish(false));
 });
}
async function initialize(env,{success=true,port=5000}={}){
 assert.equal(await listening(port),false,'The initialization test port must be free.');
 const processState=launch(['--initialize-database','--urls',`http://127.0.0.1:${port}`],{...env,K_REVISION:'unrelated-job-revision'});
 const deadline=Date.now()+180000;
 try{
  while(!processState.closed&&Date.now()<deadline){
   assert.equal(await listening(port),false,'The initializer must not start an HTTP listener.');
   await Promise.race([processState.done,pause(250)]);
  }
  const result=await bounded(processState.done,1000,'Database initialization did not finish within three minutes.');
  if(success)assert.equal(result.code,0,'The actual database initializer failed.');
  else assert.notEqual(result.code,0,'An invalid initialization contract unexpectedly succeeded.');
  assert.doesNotMatch(processState.output,/Now listening on:|Application started\./,'Initialization must exit instead of hosting the API.');
  assert.equal(await listening(port),false);
  return processState;
 }finally{await stop(processState);}
}
async function get(origin,path){
 const response=await fetch(new URL(path,origin),{redirect:'error',signal:AbortSignal.timeout(5000)});
 assert.equal(response.status,200,`${path} must be ready.`);
 return response.json();
}
async function serve(env,action,{port=5000}={}){
 assert.equal(await listening(port),false,'The API test port must be free.');
 const origin=`http://127.0.0.1:${port}`,processState=launch(['--urls',origin],env);
 const deadline=Date.now()+45000;
 try{
  let health;
  while(!processState.closed&&Date.now()<deadline){
   try{health=await get(origin,'/api/health');break;}catch{await pause(100);}
  }
  assert.ok(health,'The initialized API did not become ready.');
  assert.equal(health.status,'ready');assert.equal(health.deployment,env.Deployment__Environment);
  assert.equal(health.initializationDeploymentId,env.Database__InitializationMode==='deployment'?env.Database__DeploymentId:null,'Readiness must distinguish deployment-only serving from the explicitly enabled local initializer.');
  assert.equal(health.testDataVersion,env.Deployment__Environment==='test'?catalog.version:null);
  await action({origin,health,processState});
 }finally{await stop(processState);}
}
async function rejectsServing(env){
 const processState=launch(['--urls','http://127.0.0.1:5000'],env);
 try{
  const result=await bounded(processState.done,20000,'An invalid serving contract must fail before listening.');
  assert.notEqual(result.code,0,'An invalid serving contract unexpectedly succeeded.');
  assert.doesNotMatch(processState.output,/Now listening on:|Application started\./);
  assert.equal(await listening(5000),false);
 }finally{await stop(processState);}
}
function sentinel(){return query("SELECT Name,Credits FROM Users WHERE Email='anna@otthonra.local'");}
function changeSentinel(name,credits){
 assert.match(name,/^[a-z -]+$/);assert.ok(Number.isInteger(credits)&&credits>0);
 query(`UPDATE Users SET Name='${name}',Credits=${credits} WHERE Email='anna@otthonra.local'`);
 assert.equal(sentinel(),`${name}\t${credits}`);
}
function receipts(){return query('SELECT DeploymentId,DeploymentImage,ContractHash,RequestedAt,CompletedAt,DeploymentName,SeedTestFixtures,SeedDemo,TestDataVersion FROM __OtthonraDeploymentInitializations ORDER BY DeploymentId');}
function artifacts(){
 return query("SELECT (SELECT GROUP_CONCAT(CONCAT(Version,':',AppliedAt) ORDER BY Version) FROM __OtthonraSchemaVersions),"
  +"(SELECT GROUP_CONCAT(CONCAT(RevisionId,':',Version,':',AppliedAt) ORDER BY RevisionId) FROM __OtthonraTestSeeds),"
  +"(SELECT CONCAT(SourceSha256,':',FeatureCount,':',ImportedAt) FROM __OtthonraNeighborhoodDataset WHERE Id=1),"
  +"(SELECT CONCAT(SourceSha256,':',ReclassifiedAt) FROM __OtthonraNeighborhoodMembership WHERE Id=1),"
  +"(SELECT CONCAT(DatasetVersion,':',PolicyVersion,':',ReclassifiedAt) FROM __OtthonraStreetAssociation WHERE Id=1),"
  +"(SELECT CONCAT(Version,':',AreaCount,':',MemberCount,':',ImportedAt,':',PointsVersion) FROM __OtthonraMatchingGeography WHERE Id=1),"
  +"(SELECT GROUP_CONCAT(CONCAT(Version,':',AppliedAt) ORDER BY Version) FROM __OtthonraNotificationBackfills)");
}

try{
 const a=settings();
 // Both actual processes race for the deployment lock. Both must finish, while
 // the immutable receipt and fixture reset are committed exactly once.
 await Promise.all([initialize(a),initialize(a,{port:5001})]);
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-a'"),'1');
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraTestSeeds WHERE RevisionId='ci-deployment-a'"),'1');
 assert.equal(query('SELECT COUNT(*) FROM Users'),String(catalog.users.length));
 changeSentinel('ci initialization preservation sentinel',777);
 const aReceipt=receipts(),aArtifacts=artifacts();
 await initialize(a);
 assert.equal(receipts(),aReceipt,'Retrying a completed deployment must not replace its receipt.');
 assert.equal(artifacts(),aArtifacts,'Retrying a completed deployment must not rerun imports, backfills or seeds.');
 assert.equal(sentinel(),'ci initialization preservation sentinel\t777');

 query(`CREATE USER '${readUser}'@'%' IDENTIFIED BY '${readPassword}'; GRANT SELECT ON otthonra_ci.* TO '${readUser}'@'%'`,{admin:true});
 readUserCreated=true;
 const readOnly=settings('ci-deployment-a',0,{ConnectionStrings__MySql:connection.replace('User=otthonra;Password=ci-only-password',`User=${readUser};Password=${readPassword}`)+';AllowPublicKeyRetrieval=true'});
 for(let restart=0;restart<2;restart++)await serve(readOnly,async({origin,health})=>{
  assert.equal(health.neighborhoodCount,4308);assert.equal(health.streetCount,123354);
  const landing=await get(origin,'/api/public/landing');
  assert.ok(landing.properties.length>0&&landing.searches.length>0,'Anonymous listings must work with the read-only serving identity.');
  const listing=await get(origin,`/api/public/listings/property/${landing.properties[0].sourceKey}`);
  assert.equal(listing.kind,'property');
  assert.equal(sentinel(),'ci initialization preservation sentinel\t777');
 });
 assert.equal(receipts(),aReceipt);assert.equal(artifacts(),aArtifacts);

 await rejectsServing(settings('ci-deployment-missing',2000));
 await rejectsServing(settings('ci-deployment-a',0,{Database__DeploymentImage:otherImage}));
 await rejectsServing(settings('ci-deployment-a',1));
 await rejectsServing(settings('ci-deployment-a',0,{K_REVISION:'unrelated-serving-revision'}));
 await rejectsServing(settings('ci-deployment-a',0,{Database__SeedTestFixtures:'false'}));
 await initialize(settings('ci-deployment-a',0,{Database__DeploymentImage:otherImage}),{success:false});
 assert.equal(sentinel(),'ci initialization preservation sentinel\t777');assert.equal(receipts(),aReceipt);

 // A completed marker is not sufficient if its contract or associated import
 // metadata was changed. Serving must fail instead of repairing either value.
 const contract=query("SELECT ContractHash FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-a'");
 assert.match(contract,/^[a-f0-9]{64}$/);
 try{
  query("UPDATE __OtthonraDeploymentInitializations SET ContractHash='"+'c'.repeat(64)+"' WHERE DeploymentId='ci-deployment-a'");
  await rejectsServing(readOnly);
  await initialize(a,{success:false});
 }finally{query(`UPDATE __OtthonraDeploymentInitializations SET ContractHash='${contract}' WHERE DeploymentId='ci-deployment-a'`);}
 const associationVersion=query('SELECT DatasetVersion FROM __OtthonraStreetAssociation WHERE Id=1');
 assert.match(associationVersion,/^[a-f0-9]{64}$/);
 try{
  query("UPDATE __OtthonraStreetAssociation SET DatasetVersion='"+'d'.repeat(64)+"' WHERE Id=1");
  await rejectsServing(readOnly);
  assert.equal(query('SELECT DatasetVersion FROM __OtthonraStreetAssociation WHERE Id=1'),'d'.repeat(64),'Serving must not repair stale import metadata.');
 }finally{query(`UPDATE __OtthonraStreetAssociation SET DatasetVersion='${associationVersion}' WHERE Id=1`);}
 const associationPolicy=query('SELECT PolicyVersion FROM __OtthonraStreetAssociation WHERE Id=1');
 assert.equal(associationPolicy,'20261129-validated-street-associations-v1');
 try{
  query("UPDATE __OtthonraStreetAssociation SET PolicyVersion='' WHERE Id=1");
  await rejectsServing(readOnly);
  assert.equal(query('SELECT LENGTH(PolicyVersion) FROM __OtthonraStreetAssociation WHERE Id=1'),'0','Serving must not silently trust or repair the pre-validation association policy.');
 }finally{query(`UPDATE __OtthonraStreetAssociation SET PolicyVersion='${associationPolicy}' WHERE Id=1`);}
 assert.equal(receipts(),aReceipt);assert.equal(artifacts(),aArtifacts);

 await initialize(settings('ci-deployment-b',1000));
 const anna=catalog.users.find(user=>user.email==='anna@otthonra.local');
 assert.equal(sentinel(),`${anna.name}\t${anna.startingCredits??100}`,'A new deployment must restore the fixtures even when the catalog version is unchanged.');
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraTestSeeds WHERE RevisionId='ci-deployment-b'"),'1');
 changeSentinel('ci newer deployment sentinel',776);
 const bReceipt=receipts(),bArtifacts=artifacts();
 await initialize(a);
 assert.equal(sentinel(),'ci newer deployment sentinel\t776','A completed old deployment cannot reset newer work.');
 assert.equal(receipts(),bReceipt);assert.equal(artifacts(),bArtifacts);
 await initialize(settings('ci-deployment-unseen-older',-1000),{success:false});
 assert.equal(sentinel(),'ci newer deployment sentinel\t776','A previously unseen old deployment cannot roll back the current one.');
 assert.equal(receipts(),bReceipt);assert.equal(artifacts(),bArtifacts);

 // Fail a real seed INSERT after initialization has begun. The transactional
 // reset must roll back and no successful deployment receipt may be published.
 const c=settings('ci-deployment-c',2000);
 query("CREATE TRIGGER ci_deployment_seed_failure BEFORE INSERT ON Users FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='CI initialization fault'",{admin:true});
 try{
  await initialize(c,{success:false});
  assert.equal(query("SELECT COUNT(*) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-c'"),'0');
  assert.equal(query("SELECT COUNT(*) FROM __OtthonraTestSeeds WHERE RevisionId='ci-deployment-c'"),'0');
  assert.equal(sentinel(),'ci newer deployment sentinel\t776','A failed fixture reset must preserve the previous deployment data.');
  assert.equal(receipts(),bReceipt);assert.equal(artifacts(),bArtifacts);
 }finally{query('DROP TRIGGER ci_deployment_seed_failure',{admin:true});}
 await initialize(c);
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-c'"),'1');
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraTestSeeds WHERE RevisionId='ci-deployment-c'"),'1');
 changeSentinel('ci recovered deployment sentinel',775);

 const production=settings('ci-deployment-production',3000,{Deployment__Environment:'production',Database__SeedDemo:'true',Credits__EnableDemoTopup:'false',Geocoding__EnableTestGeocoder:'false'});
 await initialize(production);
 assert.equal(sentinel(),'ci recovered deployment sentinel\t775','Ordinary Production must ignore the enabled disposable-seed flag.');
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraTestSeeds WHERE RevisionId='ci-deployment-production'"),'0');
 assert.equal(query("SELECT CONCAT(SeedTestFixtures,':',SeedDemo) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-production'"),'0:0');
 // Reproduce an earlier partial migration: all4308 rows and the source hash
 // are current, but the unified-storage marker is absent and one valid polygon
 // contains unrelated geometry. The next explicit local initialization must
 // rebuild from the packaged source instead of accepting a count-only check.
 const local=settings('ci-deployment-c',2000,{Database__InitializationMode:'',Database__Initialize:'true'});
 const quarter=query("SELECT Id FROM MatchingLocationAreas WHERE Kind='neighborhood' ORDER BY Id LIMIT 1");
 assert.match(quarter,/^neighborhood:[a-f0-9]{24}$/);
 const boundarySignature=()=>query(`SELECT SHA2(CONCAT_WS('|',HEX(ST_AsWKB(Boundary)),West,South,East,North),256) FROM MatchingLocationAreas WHERE Id='${quarter}'`);
 const originalBoundary=boundarySignature();assert.match(originalBoundary,/^[a-f0-9]{64}$/);
 query(`START TRANSACTION;
  UPDATE MatchingLocationAreas SET Boundary=ST_GeomFromText('POLYGON((19 47,19.01 47,19.01 47.01,19 47.01,19 47))',4326,'axis-order=long-lat'),
    West=19,South=47,East=19.01,North=47.01 WHERE Id='${quarter}';
  DELETE FROM __OtthonraSchemaVersions WHERE Version='20261129-unified-neighborhood-geometries';
  COMMIT`);
 assert.notEqual(boundarySignature(),originalBoundary,'The partial-migration fixture must actually alter a boundary.');
 assert.equal(query("SELECT COUNT(*) FROM MatchingLocationAreas WHERE Kind='neighborhood'"),'4308');
 await serve(local,async()=>{
  assert.equal(boundarySignature(),originalBoundary,'An absent unified-storage receipt must reimport canonical geometry even when the count and source version match.');
  assert.equal(query("SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='20261129-unified-neighborhood-geometries'"),'1');
  assert.equal(sentinel(),'ci recovered deployment sentinel\t775','Repairing geometry must not reset an already seeded revision.');
 });

 // The current revision is already in seed history. Deliberately reproduce a
 // pre-conversion nullable point and fail seeding after the scoped TEST cleanup
 // committed. Its durable pending marker must survive this process failure and
 // permit a same-revision retry to rebuild fixtures exactly once.
 const seedHistory=query('SELECT GROUP_CONCAT(RevisionId ORDER BY RevisionId) FROM __OtthonraTestSeeds');
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraTestSeeds WHERE RevisionId='ci-deployment-c'"),'1');
 query('ALTER TABLE Properties DROP INDEX SX_Properties_Position, MODIFY COLUMN Position POINT NULL SRID 4326');
 query('UPDATE Properties SET Position=NULL ORDER BY Id LIMIT 1');
 assert.equal(query('SELECT COUNT(*) FROM Properties WHERE Position IS NULL'),'1');
 query("CREATE TRIGGER ci_location_reseed_failure BEFORE INSERT ON Users FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='CI location reseed fault'",{admin:true});
 try{
  await rejectsServing(local);
  assert.equal(query('SELECT COUNT(*) FROM Users'),'0','Only the explicitly disposable TEST graph may be cleared for an unlocated legacy property.');
  assert.equal(query("SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='20261129-location-reseed-pending'"),'1','A failed seed must retain the durable cleanup-to-reseed handoff.');
  assert.equal(query('SELECT GROUP_CONCAT(RevisionId ORDER BY RevisionId) FROM __OtthonraTestSeeds'),seedHistory,'Cleanup must preserve the seen revision history.');
 }finally{query('DROP TRIGGER ci_location_reseed_failure',{admin:true});}
 await serve(local,async()=>{
  assert.equal(query('SELECT COUNT(*) FROM Users'),String(catalog.users.length),'The same recorded revision must reseed after an interrupted migration cleanup.');
  assert.equal(sentinel(),`${anna.name}\t${anna.startingCredits??100}`,'Recovery must restore actual fixture content, not only the expected table counts.');
  assert.equal(query('SELECT COUNT(*) FROM Properties'),String(catalog.fixtures.filter(row=>row.kind==='property').length));
  assert.equal(query("SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='20261129-location-reseed-pending'"),'0','Only a committed successful seed may clear the pending marker.');
  assert.equal(query('SELECT GROUP_CONCAT(RevisionId ORDER BY RevisionId) FROM __OtthonraTestSeeds'),seedHistory,'Recovery must reuse the original revision instead of inventing a new one.');
  assert.equal(query("SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='Position'"),'NO');
  assert.equal(query("SELECT SRS_ID FROM information_schema.ST_GEOMETRY_COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='Position'"),'4326');
  assert.equal(query("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND INDEX_NAME='SX_Properties_Position' AND INDEX_TYPE='SPATIAL'"),'1');
 });
 changeSentinel('ci migration recovery sentinel',774);
 const recoveredArtifacts=artifacts();
 await serve(local,async()=>assert.equal(sentinel(),'ci migration recovery sentinel\t774','A restart after successful reseeding must preserve subsequent edits.'));
 assert.equal(artifacts(),recoveredArtifacts,'Recovery must finish once; the next same-revision start must preserve all initialization markers.');
 console.log('Deployment initialization passed: concurrent exactly-once completion, read-only serving/restarts, immutable receipts, mismatch failures, new-deployment reset, retry/old-deployment safety, Production seed guards, canonical geometry repair and durable same-revision TEST migration recovery.');
}finally{
 await Promise.allSettled([...children].map(stop));
 if(readUserCreated)query(`DROP USER '${readUser}'@'%'`,{admin:true});
}
