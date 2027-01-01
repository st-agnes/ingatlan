import {testStreetAddress} from './smoke-address.mjs';
/** Actual process/MySQL checks for deploy-once initialization; disposable GitHub CI only. */
import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {access, readFile} from 'node:fs/promises';
import {createConnection} from 'node:net';
import {randomUUID} from 'node:crypto';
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
const derivedNeighborhoodVersion='20261130-derived-neighborhood-names';
const messageReadVersion='20261212-conversation-message-read-state';
const profileActivityVersion='20261212-profile-activity-and-match-views';
const activityStatisticsVersion='20261213-profile-activity-statistics';
const wholeSearchRoomsVersion='20261221-whole-search-room-bounds';
const constructionYearVersion='20261221-construction-year-and-lift-floors';
const reconsiderVersion='20261228-decision-reconsideration';
const directPhotoUploadsVersion='20270108-direct-r2-photo-uploads';
const requestedAt=new Date(Date.now()-60000),timestamp=offset=>new Date(requestedAt.getTime()+offset).toISOString();
const readUser='otthonra_init_readonly_ci',readPassword='ci-only-deployment-read-password';
const children=new Set(),pause=milliseconds=>new Promise(done=>setTimeout(done,milliseconds));
let readUserCreated=false,requiredPropertyWritesChecked=false,wholeSearchWritesChecked=false,constructionYearWritesChecked=false;

function query(sql,{admin=false,captureErrors=false}={}){
 return execFileSync('docker',['exec','--env',`MYSQL_PWD=${admin?'ci-only-root-password':'ci-only-password'}`,container,
  'mysql',`--user=${admin?'root':'otthonra'}`,'--default-character-set=utf8mb4','--batch','--skip-column-names',
  'otthonra_ci','--execute','SET SESSION group_concat_max_len=65536; '+sql],{encoding:'utf8',timeout:20000,maxBuffer:1024*1024,
   ...(captureErrors?{stdio:['ignore','pipe','pipe']}:{})}).trim();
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
async function api(origin,path,{token,method='GET',body,status=200}={}){
 const response=await fetch(new URL(path,origin),{method,redirect:'error',signal:AbortSignal.timeout(10000),
  headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body===undefined?{}:{'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)})});
 assert.equal(response.status,status,`${method} ${path} must be ready.`);
 return response.json();
}
const get=(origin,path)=>api(origin,path);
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
function sentinel(){return query("SELECT CONCAT_WS(' ',NULLIF(LastName,''),FirstName),Credits FROM Users WHERE Email='anna@otthonra.local'");}
function changeSentinel(name,credits){
 assert.match(name,/^[a-z -]+$/);assert.ok(Number.isInteger(credits)&&credits>0);
 query(`UPDATE Users SET FirstName='${name}',LastName='',Credits=${credits} WHERE Email='anna@otthonra.local'`);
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
  +"(SELECT GROUP_CONCAT(CONCAT(Version,':',AppliedAt) ORDER BY Version) FROM __OtthonraNotificationBackfills),"
  +"(SELECT CONCAT(RevisionId,':',`Before`,':',IFNULL(CompletedAt,'pending')) FROM __OtthonraTestPhotoCleanup WHERE Id=1)");
}
function requiredPropertyStorage(){
 assert.equal(query("SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND CONSTRAINT_TYPE='CHECK' AND CONSTRAINT_NAME IN ('CK_Properties_RequiredCondition','CK_Properties_FloorMetadata')"),'2','Fresh and upgraded SQL schemas must enforce the same mandatory seller attributes.');
 assert.equal(query("SELECT COUNT(*) FROM Properties WHERE `Condition` IS NULL OR (Type='Telek' AND `Condition`<>'') OR (Type<>'Telek' AND BINARY `Condition` NOT IN ('Felújítandó','Átlagos','Jó','Új/felújított')) OR (Type='Lakás' AND (Floor IS NULL OR BuildingFloors IS NULL)) OR (Type IN ('Ház','Telek') AND (Floor IS NOT NULL OR BuildingFloors IS NOT NULL))"),'0','Deployment initialization must leave every seller row valid for its property type.');
 if(requiredPropertyWritesChecked)return;
 const id=query("SELECT Id FROM Properties WHERE Type='Lakás' ORDER BY Id LIMIT 1");
 assert.match(id,/^[a-f0-9-]{36}$/i,'The fixture must provide an apartment for actual SQL constraint checks.');
 const snapshot=()=>query(`SELECT JSON_OBJECT('type',Type,'condition',\`Condition\`,'floor',Floor,'height',BuildingFloors,'upper',FloorIsUpperRange) FROM Properties WHERE Id='${id}'`);
 const before=snapshot();
 for(const [changes,constraint,label] of [
  ["`Condition`=''",'CK_Properties_RequiredCondition','An unspecified seller condition'],
  ["`Condition`='Felújított'",'CK_Properties_RequiredCondition','A noncanonical condition alias'],
  ['Floor=NULL','CK_Properties_FloorMetadata','An apartment without its floor'],
  ['BuildingFloors=NULL','CK_Properties_FloorMetadata','An apartment without the building floor count'],
  ["Type='Ház',Floor=1,BuildingFloors=1,FloorIsUpperRange=FALSE",'CK_Properties_FloorMetadata','A house retaining inapplicable apartment floor fields']
 ]){
  let failure;
  try{query(`START TRANSACTION; UPDATE Properties SET ${changes} WHERE Id='${id}'; ROLLBACK;`,{captureErrors:true});}
  catch(error){failure=error;}
  assert.ok(failure,`${label} must be rejected by MySQL itself.`);
  const diagnostic=String(failure.stderr??'');
  assert.ok(/\bERROR 3819\b/.test(diagnostic)&&diagnostic.includes(constraint),`${label} must fail specifically on the expected MySQL CHECK.`);
  assert.equal(snapshot(),before,'A rejected SQL write must leave the fixture unchanged.');
 }
 // Both success and failure close an uncommitted connection or explicitly roll
 // back. These probes cannot alter the prepared matching/activity scenarios.
 query(`START TRANSACTION; UPDATE Properties SET Type='Ház',Floor=NULL,BuildingFloors=NULL,FloorIsUpperRange=FALSE WHERE Id='${id}'; ROLLBACK;`);
 query(`START TRANSACTION; UPDATE Properties SET Type='Üzlethelyiség',Rooms=0,WholeRooms=NULL,HalfRooms=NULL,Floor=NULL,BuildingFloors=NULL,FloorIsUpperRange=FALSE WHERE Id='${id}'; ROLLBACK;`);
 assert.equal(snapshot(),before,'Valid house floor values must be accepted without changing the fixture.');
 const landId=query("SELECT Id FROM Properties WHERE Type='Telek' ORDER BY Id LIMIT 1");
 assert.match(landId,/^[a-f0-9-]{36}$/i,'The fixture must provide a canonical land row for land-specific floor checks.');
 const landSnapshot=()=>query(`SELECT JSON_OBJECT('type',Type,'condition',\`Condition\`,'rooms',Rooms,'floor',Floor,'height',BuildingFloors,'upper',FloorIsUpperRange) FROM Properties WHERE Id='${landId}'`);
 const landBefore=landSnapshot();
 query(`START TRANSACTION; UPDATE Properties SET Floor=NULL,BuildingFloors=NULL,FloorIsUpperRange=FALSE WHERE Id='${landId}'; ROLLBACK;`);
 assert.equal(landSnapshot(),landBefore,'Canonical land must accept inapplicable floor values without changing its other cleared residential facts.');
 requiredPropertyWritesChecked=true;
}
function derivedNeighborhoodStorage(){
 requiredPropertyStorage();
 wholeSearchRoomStorage();
 constructionYearStorage();
 messageReadStorage();
 assert.equal(query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='Neighborhood'"),'0','The completed initializer must remove duplicated neighborhood label storage.');
 assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${derivedNeighborhoodVersion}'`),'1','The repeatable drop must publish one schema receipt.');
 return query(`SELECT AppliedAt FROM __OtthonraSchemaVersions WHERE Version='${derivedNeighborhoodVersion}'`);
}
function constructionYearStorage(){
 assert.equal(query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='ConstructionAge'"),'0','Age categories must not be a second persisted property fact.');
 assert.equal(query("SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND CONSTRAINT_NAME='CK_Properties_ConstructionYear' AND CONSTRAINT_TYPE='CHECK'"),'1');
 assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${constructionYearVersion}'`),'1');
 assert.equal(query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='SearchRequests' AND COLUMN_NAME='HigherFloorWithElevator' AND IS_NULLABLE='NO'"),'1');
 if(constructionYearWritesChecked)return;
 const id=query("SELECT Id FROM Properties WHERE Type='Lakás' ORDER BY Id LIMIT 1");assert.match(id,/^[a-f0-9-]{36}$/i);
 const snapshot=()=>query(`SELECT COALESCE(ConstructionYear,'NULL'),ConstructionYearExact,COALESCE(CreationRequestId,'NULL'),COALESCE(CreationRequestHash,'NULL') FROM Properties WHERE Id='${id}'`);
 const before=snapshot();
 for(const values of ['ConstructionYear=1949,ConstructionYearExact=0','ConstructionYear=NULL,ConstructionYearExact=1','ConstructionYear=1950,ConstructionYearExact=1','ConstructionYear=2000,ConstructionYearExact=2']){
  let failure;try{query(`START TRANSACTION; UPDATE Properties SET ${values} WHERE Id='${id}'; ROLLBACK;`,{captureErrors:true});}catch(error){failure=error;}
  assert.ok(failure);assert.match(String(failure.stderr??''),/ERROR 3819.*CK_Properties_ConstructionYear/s);assert.equal(snapshot(),before);
 }
 for(const values of ['ConstructionYear=NULL,ConstructionYearExact=0','ConstructionYear=1950,ConstructionYearExact=0','ConstructionYear=2000,ConstructionYearExact=1']){
  query(`START TRANSACTION; UPDATE Properties SET ${values} WHERE Id='${id}'; ROLLBACK;`);assert.equal(snapshot(),before);
 }
 constructionYearWritesChecked=true;
}
function wholeSearchRoomStorage(){
 assert.equal(query("SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='SearchRequests' AND CONSTRAINT_TYPE='CHECK' AND CONSTRAINT_NAME='CK_SearchRequests_WholeRoomBounds'"),'1','Fresh and upgraded SQL must require positive whole search-room bounds.');
 assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${wholeSearchRoomsVersion}'`),'1','Serving requires the completed whole-room schema receipt.');
 assert.equal(query('SELECT COUNT(*) FROM SearchRequests WHERE (MinRooms IS NOT NULL AND (MinRooms<1 OR MOD(MinRooms,1)<>0)) OR (MaxRooms IS NOT NULL AND (MaxRooms<1 OR MOD(MaxRooms,1)<>0)) OR MinRooms>MaxRooms'),'0');
 if(wholeSearchWritesChecked)return;
 const id=query("SELECT Id FROM SearchRequests WHERE Type='Lakás' ORDER BY Id LIMIT 1");assert.match(id,/^[a-f0-9-]{36}$/i);
 const snapshot=()=>query(`SELECT COALESCE(MinRooms,'NULL'),COALESCE(MaxRooms,'NULL'),COALESCE(CreationRequestId,'NULL'),COALESCE(CreationRequestHash,'NULL') FROM SearchRequests WHERE Id='${id}'`);
 const before=snapshot();
 for(const changes of ['MinRooms=0,MaxRooms=NULL','MinRooms=2.5,MaxRooms=NULL','MinRooms=NULL,MaxRooms=2.5','MinRooms=4,MaxRooms=3']){
  let failure;try{query(`START TRANSACTION; UPDATE SearchRequests SET ${changes} WHERE Id='${id}'; ROLLBACK;`,{captureErrors:true});}catch(error){failure=error;}
  assert.ok(failure,'MySQL itself must reject invalid room bounds.');
  assert.match(String(failure.stderr??''),/ERROR 3819.*CK_SearchRequests_WholeRoomBounds/s);
  assert.equal(snapshot(),before,'A rejected write must preserve the criterion and original creation receipt.');
 }
 for(const changes of ['MinRooms=NULL,MaxRooms=NULL','MinRooms=2,MaxRooms=3']){
  query(`START TRANSACTION; UPDATE SearchRequests SET ${changes} WHERE Id='${id}'; ROLLBACK;`);assert.equal(snapshot(),before);
 }
 wholeSearchWritesChecked=true;
}
function messageReadStorage({receipt=true}={}){
 assert.equal(query("SELECT CONCAT(IS_NULLABLE,':',COLUMN_TYPE) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Messages' AND COLUMN_NAME='ReadAt'"),'YES:datetime(6)','Message read receipts must be nullable and durable at microsecond precision.');
 assert.equal(query("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Messages' AND INDEX_NAME='IX_Messages_MatchId_ReadAt_SenderId'"),'MatchId,ReadAt,SenderId','Unread counts must have their conversation/read/sender index.');
 if(!receipt)return;
 assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${messageReadVersion}'`),'1','Serving requires a completed message-read schema receipt.');
 return query(`SELECT AppliedAt FROM __OtthonraSchemaVersions WHERE Version='${messageReadVersion}'`);
}
function profileActivityStorage({receipt=true}={}){
 for(const [column,profile] of [['SellerSeenAt','PropertyId'],['BuyerSeenAt','SearchRequestId']]){
  assert.equal(query(`SELECT CONCAT(IS_NULLABLE,':',COLUMN_TYPE) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Matches' AND COLUMN_NAME='${column}'`),'YES:datetime(6)');
  assert.equal(query(`SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Matches' AND INDEX_NAME='IX_Matches_${profile}_${column}'`),`${profile},${column}`);
 }
 if(!receipt)return;
 assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${profileActivityVersion}'`),'1');
 return query(`SELECT AppliedAt FROM __OtthonraSchemaVersions WHERE Version='${profileActivityVersion}'`);
}
function matchViewsState(){return query("SELECT Id,COALESCE(DATE_FORMAT(SellerSeenAt,'%Y-%m-%d %H:%i:%s.%f'),'unseen'),COALESCE(DATE_FORMAT(BuyerSeenAt,'%Y-%m-%d %H:%i:%s.%f'),'unseen') FROM Matches ORDER BY Id");}
function messagesWithoutReadState(){return query('SELECT Id,MatchId,SenderId,Text,CreatedAt FROM Messages ORDER BY Id');}
function messageReadState(){return query("SELECT Id,COALESCE(DATE_FORMAT(ReadAt,'%Y-%m-%d %H:%i:%s.%f'),'unread') FROM Messages ORDER BY Id");}
function incomingReadState(){return query("SELECT Id,COALESCE(DATE_FORMAT(RecipientSeenAt,'%Y-%m-%d %H:%i:%s.%f'),'unseen') FROM Decisions ORDER BY Id");}
function activityStatisticsStorage({receipt=true}={}){
 assert.equal(query("SELECT CONCAT(IS_NULLABLE,':',COLUMN_TYPE) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Decisions' AND COLUMN_NAME='RecipientSeenAt'"),'YES:datetime(6)');
 assert.equal(query("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='SearchImpressions'"),'1');
 assert.equal(query("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='SearchImpressions' AND INDEX_NAME='IX_SearchImpressions_SearchRequestId_ViewerUserId'"),'SearchRequestId,ViewerUserId');
 assert.equal(query("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Decisions' AND INDEX_NAME='IX_Decisions_SearchStats'"),'SearchRequestId,ActorKind,Liked,ActorUserId,PropertyId');
 if(!receipt)return;
 assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${activityStatisticsVersion}'`),'1');
 return query(`SELECT AppliedAt FROM __OtthonraSchemaVersions WHERE Version='${activityStatisticsVersion}'`);
}
function locationStorage(){
 return {
  properties:query('SELECT Id,OwnerId,HEX(ST_AsWKB(Position)),CreationRequestId,CreationRequestHash,CreationRequestHashVersion FROM Properties ORDER BY Id'),
  memberships:query('SELECT PropertyId,NeighborhoodId FROM PropertyNeighborhoods ORDER BY PropertyId,NeighborhoodId'),
  searches:query('SELECT Id,OwnerId,CreationRequestId,CreationRequestHash FROM SearchRequests ORDER BY Id'),
  selections:query('SELECT SearchRequestId,LocationId,SortOrder FROM SearchLocations ORDER BY SearchRequestId,SortOrder,LocationId')
 };
}
function decisionReconsiderationStorage(){
 const clause=query("SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='CK_DecisionChangeReceipt_Action'");
 assert.match(clause,/reconsider/,'Fresh and upgraded receipt CHECKs must permit atomic reconsideration.');
 assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${reconsiderVersion}'`),'1','Serving requires the completed receipt-action upgrade.');
 return query(`SELECT AppliedAt FROM __OtthonraSchemaVersions WHERE Version='${reconsiderVersion}'`);
}
function legacyReconsiderationFixture(){
 query(`ALTER TABLE DecisionChangeReceipts DROP CHECK CK_DecisionChangeReceipt_Action,
  ADD CONSTRAINT CK_DecisionChangeReceipt_Action CHECK (Action IN ('resend','accept','release'));
  DELETE FROM __OtthonraSchemaVersions WHERE Version='${reconsiderVersion}'`);
 assert.doesNotMatch(query("SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='CK_DecisionChangeReceipt_Action'"),/reconsider/);
}
function legacyNeighborhoodFixture(id){
 // This smoke owns a stopped disposable CI database. Normal application starts
 // never add the retired column; only this pre-upgrade fixture reconstructs it.
 derivedNeighborhoodStorage();
 assert.match(id,/^[a-f0-9-]{36}$/);
 query(`ALTER TABLE Properties ADD COLUMN Neighborhood varchar(255) NOT NULL DEFAULT '';
  UPDATE Properties SET Neighborhood='Nagyerdő környéke' WHERE Id='${id}';
  DELETE FROM __OtthonraSchemaVersions WHERE Version='${derivedNeighborhoodVersion}'`);
 assert.equal(query(`SELECT Neighborhood FROM Properties WHERE Id='${id}'`),'Nagyerdő környéke','The old-schema fixture must contain the conflicting label before upgrading.');
}
function canonicalNeighborhoods(property){
 assert.deepEqual(property.neighborhoodIds,property.neighborhoods.map(area=>area.id));
 assert.equal(property.neighborhood,property.neighborhoods.map(area=>area.name).join(', '));
 assert.ok(property.neighborhoods.every(area=>area.city===property.city));
 assert.equal(property.neighborhood.includes('Nagyerdő környéke'),false,'Removed legacy text cannot override point-derived membership.');
}

try{
 const a=settings();
 // Both actual processes race for the deployment lock. Both must finish, while
 // the immutable receipt and fixture reset are committed exactly once.
 await Promise.all([initialize(a),initialize(a,{port:5001})]);
 derivedNeighborhoodStorage();
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-a'"),'1');
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraTestSeeds WHERE RevisionId='ci-deployment-a'"),'1');
 assert.equal(query("SELECT CONCAT(RevisionId,':',CompletedAt IS NOT NULL) FROM __OtthonraTestPhotoCleanup WHERE Id=1"),'ci-deployment-a:1',
  'An empty R2-disabled test deployment can complete without any storage connection.');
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
 const directPhotoAppliedAt=query(`SELECT DATE_FORMAT(AppliedAt,'%Y-%m-%d %H:%i:%s.%f') FROM __OtthonraSchemaVersions WHERE Version='${directPhotoUploadsVersion}'`);
 assert.match(directPhotoAppliedAt,/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6}$/);
 query(`DELETE FROM __OtthonraSchemaVersions WHERE Version='${directPhotoUploadsVersion}'`);
 try{
  await rejectsServing(readOnly);
  await initialize(a,{success:false});
  assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${directPhotoUploadsVersion}'`),'0','Serving and completed initialization cannot invent a missing direct-upload schema receipt.');
  assert.equal(receipts(),aReceipt,'A missing photo-upload schema must not replace any completed deployment receipt.');
 }finally{query(`INSERT INTO __OtthonraSchemaVersions (Version,AppliedAt) VALUES ('${directPhotoUploadsVersion}','${directPhotoAppliedAt}')`);}
 assert.equal(artifacts(),aArtifacts,'Readiness rejection must leave existing initialization artifacts intact.');
 for(let restart=0;restart<2;restart++)await serve(readOnly,async({origin,health})=>{
  derivedNeighborhoodStorage();
  assert.equal(health.neighborhoodCount,4308);assert.equal(health.streetCount,123354);
  const landing=await get(origin,'/api/public/landing');
  assert.ok(landing.properties.length>0&&landing.searches.length>0,'Anonymous listings must work with the read-only serving identity.');
  const listing=await get(origin,`/api/public/listings/property/${landing.properties[0].sourceKey}`);
  assert.equal(listing.kind,'property');
  canonicalNeighborhoods(listing.listing);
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
 assert.equal(associationPolicy,'20261226-postal-or-map-land-v3');
 try{
  query("UPDATE __OtthonraStreetAssociation SET PolicyVersion='' WHERE Id=1");
  await rejectsServing(readOnly);
  assert.equal(query('SELECT LENGTH(PolicyVersion) FROM __OtthonraStreetAssociation WHERE Id=1'),'0','Serving must not silently trust or repair the pre-validation association policy.');
 }finally{query(`UPDATE __OtthonraStreetAssociation SET PolicyVersion='${associationPolicy}' WHERE Id=1`);}
 assert.equal(receipts(),aReceipt);assert.equal(artifacts(),aArtifacts);

 // A reset must retain known remote cleanup work even if storage is disabled.
 // No network is contacted: this intentionally orphaned opaque ID has no real
 // object, and the separately mocked storage tests exercise provider replies.
 const garbageId=randomUUID();
 query(`INSERT INTO __PropertyPhotoGarbage (AssetId,CreatedAt) VALUES ('${garbageId}',UTC_TIMESTAMP(6))`);
 const earlierPhotoReset=settings('ci-deployment-photo-earlier',500);
 await initialize(earlierPhotoReset,{success:false});
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-photo-earlier'"),'0',
  'Missing R2 access cannot publish a successful deployment receipt when known photos await deletion.');
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraTestSeeds WHERE RevisionId='ci-deployment-photo-earlier'"),'1',
  'The SQL reset has committed before resumable remote housekeeping begins.');
 assert.equal(query("SELECT CONCAT(RevisionId,':',CompletedAt IS NULL) FROM __OtthonraTestPhotoCleanup WHERE Id=1"),'ci-deployment-photo-earlier:1');
 const pendingArtifacts=artifacts();
 await initialize(earlierPhotoReset,{success:false});
 assert.equal(artifacts(),pendingArtifacts,'Retry without storage must preserve the reset and its pending cutoff instead of reseeding.');
 assert.equal(query(`SELECT COUNT(*) FROM __PropertyPhotoGarbage WHERE AssetId='${garbageId}'`),'1','A failed sweep cannot lose its object receipt.');
 // A former prefix sweep may have failed while only SQL-less orphan objects
 // remained. Removing this nonexistent fixture ID reconstructs that state:
 // disabling R2 in a NEW revision must inherit the earlier pending obligation.
 query(`DELETE FROM __PropertyPhotoGarbage WHERE AssetId='${garbageId}'`);
 await initialize(settings('ci-deployment-b',1000),{success:false});
 assert.equal(query("SELECT CONCAT(RevisionId,':',CompletedAt IS NULL) FROM __OtthonraTestPhotoCleanup WHERE Id=1"),'ci-deployment-b:1',
  'A new disabled-storage reset cannot erase an earlier pending prefix sweep even without SQL photo rows.');
 const newerPendingArtifacts=artifacts();
 await initialize(earlierPhotoReset,{success:false});
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-photo-earlier'"),'0',
  'An older unfinished deployment cannot publish a receipt against a newer reset.');
 assert.equal(artifacts(),newerPendingArtifacts,'The older retry must leave the latest pending cutoff intact.');
 // Acknowledge this deliberately nonexistent remote object in the disposable
 // fixture. The real callback/lock/retry completion path is tested against
 // MySQL in PropertyPhotosTests; no cloud endpoint is opened by this smoke.
 query("UPDATE __OtthonraTestPhotoCleanup SET CompletedAt=UTC_TIMESTAMP(6) WHERE Id=1 AND RevisionId='ci-deployment-b'");
 await initialize(earlierPhotoReset,{success:false});
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-photo-earlier'"),'0',
  'Completing the newer cleanup cannot turn an older unfinished deployment into the current reset.');
 await initialize(settings('ci-deployment-b',1000));
 const anna=catalog.users.find(user=>user.email==='anna@otthonra.local');
 assert.equal(sentinel(),`${[anna.lastName,anna.firstName].filter(Boolean).join(' ')}\t${anna.startingCredits??100}`,'A new deployment must restore the fixtures even when the catalog version is unchanged.');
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

 // Make an actual version-two creation receipt before reconstructing the old
 // scalar-label schema. The subsequent Production upgrade must retain it and
 // every existing point/relationship, without a TEST fixture reset hiding loss.
 const receiptInput={condition:'Jó',floor:1,buildingFloors:3,hideStreet:true,hideHouseNumber:true,title:'Városrész séma teszt · kitalált cím',city:'Debrecen',district:'',locationId:'city:Debrecen',
  type:'Lakás',price:50000000,area:65,rooms:3,constructionAge:'31–40 év közötti',...testStreetAddress({city:'Debrecen'}),
  balcony:false,elevator:false,images:[],creationRequestId:randomUUID()};
 const searchReceiptInput={title:'Egész szobás keresés eredeti létrehozási nyugtával',city:'Debrecen',locationIds:['city:Debrecen'],type:'Lakás',minRooms:2,maxRooms:5,creationRequestId:randomUUID()};
 let receiptProperty,receiptSearch,receiptToken;
 await serve(c,async({origin})=>{
  const login=await api(origin,'/api/auth/login',{method:'POST',body:{email:'anna@otthonra.local',password:catalog.password}});
  receiptToken=login.accessToken;
  receiptProperty=await api(origin,'/api/properties',{token:receiptToken,method:'POST',body:receiptInput,status:201});
  receiptSearch=await api(origin,'/api/searches',{token:receiptToken,method:'POST',body:searchReceiptInput,status:201});
  canonicalNeighborhoods(receiptProperty);assert.ok(receiptProperty.neighborhoodIds.length>0);
  assert.equal(query(`SELECT CreationRequestHashVersion FROM Properties WHERE Id='${receiptProperty.id}'`),'2');
  assert.match(query(`SELECT CreationRequestHash FROM Properties WHERE Id='${receiptProperty.id}'`),/^[A-F0-9]{64}$/);
 });

 const production=settings('ci-deployment-production',3000,{Deployment__Environment:'production',Database__SeedDemo:'true',Credits__EnableDemoTopup:'false',Geocoding__EnableTestGeocoder:'false'});
 await initialize(production);
 assert.equal(sentinel(),'ci recovered deployment sentinel\t775','Ordinary Production must ignore the enabled disposable-seed flag.');
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraTestSeeds WHERE RevisionId='ci-deployment-production'"),'0');
 assert.equal(query("SELECT CONCAT(SeedTestFixtures,':',SeedDemo) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-production'"),'0:0');
 decisionReconsiderationStorage();
 const reconsiderReceipts=()=>query("SELECT Id,ActorUserId,SourceDecisionId,Action,IFNULL(CreatedDecisionId,'NULL'),CreatedAt FROM DecisionChangeReceipts ORDER BY Id");
 const originalReconsiderReceipts=reconsiderReceipts();
 legacyReconsiderationFixture();
 await rejectsServing({...production,ConnectionStrings__MySql:readOnly.ConnectionStrings__MySql});
 assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${reconsiderVersion}'`),'0','Read-only serving cannot apply the missing action upgrade.');
 assert.doesNotMatch(query("SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='CK_DecisionChangeReceipt_Action'"),/reconsider/);
 assert.equal(reconsiderReceipts(),originalReconsiderReceipts,'An unavailable schema must leave all source and billing receipts unchanged.');
 const beforeDerivedDrop=locationStorage();
 legacyNeighborhoodFixture(receiptProperty.id);
 const beforeRejectedServing=locationStorage(),beforeRejectedReceipts=receipts();
 const readOnlyProduction={...production,ConnectionStrings__MySql:readOnly.ConnectionStrings__MySql};
 await rejectsServing(readOnlyProduction);
 assert.equal(query(`SELECT Neighborhood FROM Properties WHERE Id='${receiptProperty.id}'`),'Nagyerdő környéke','Read-only serving cannot repair a pending schema transition.');
 assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${derivedNeighborhoodVersion}'`),'0');
 assert.deepEqual(locationStorage(),beforeRejectedServing);assert.equal(receipts(),beforeRejectedReceipts);
 const derivedDeployment={...production,Database__DeploymentId:'ci-deployment-derived-neighborhoods',
  Database__DeploymentRequestedAt:timestamp(4000),K_REVISION:'ci-deployment-derived-neighborhoods'};
 // MySQL DDL commits before the marker INSERT. Fail that INSERT to exercise a
 // real interrupted drop, then retry the same deployment against the absent
 // column rather than reconstructing it or resetting ordinary Production data.
 query(`
DELIMITER //
CREATE TRIGGER ci_neighborhood_label_drop_failure BEFORE INSERT ON __OtthonraSchemaVersions FOR EACH ROW
BEGIN
 IF NEW.Version='${derivedNeighborhoodVersion}' THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='CI neighborhood schema receipt fault';
 END IF;
END//
DELIMITER ;
`,{admin:true});
 try{
  await initialize(derivedDeployment,{success:false});
  assert.equal(query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='Neighborhood'"),'0','The injected failure must occur after the actual DDL drop.');
  assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${derivedNeighborhoodVersion}'`),'0');
  assert.equal(query("SELECT COUNT(*) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-derived-neighborhoods'"),'0','A partial schema transition must not publish a completed deployment.');
  assert.deepEqual(locationStorage(),beforeDerivedDrop,'An interrupted schema marker write must preserve all existing application data.');
  await rejectsServing(readOnlyProduction);
 }finally{query('DROP TRIGGER ci_neighborhood_label_drop_failure',{admin:true});}
 await Promise.all([initialize(derivedDeployment),initialize(derivedDeployment,{port:5001})]);
 const derivedAppliedAt=derivedNeighborhoodStorage();
 const reconsiderAppliedAt=decisionReconsiderationStorage();
 assert.equal(reconsiderReceipts(),originalReconsiderReceipts,'Extending the CHECK must retain immutable decision-change receipts.');
 assert.deepEqual(locationStorage(),beforeDerivedDrop,'Dropping legacy display text must preserve all IDs, points, memberships, ordered choices and original creation receipts.');
 assert.equal(query("SELECT COUNT(*) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-derived-neighborhoods'"),'1');
 assert.equal(sentinel(),'ci recovered deployment sentinel\t775','An ordinary Production upgrade must preserve existing accounts and credits.');
 const derivedReceipts=receipts(),derivedArtifacts=artifacts();
 await initialize(derivedDeployment);
 assert.equal(derivedNeighborhoodStorage(),derivedAppliedAt);
 assert.equal(decisionReconsiderationStorage(),reconsiderAppliedAt,'Repeated initialization preserves the completed action upgrade receipt.');
 assert.equal(reconsiderReceipts(),originalReconsiderReceipts);
 assert.equal(receipts(),derivedReceipts);assert.equal(artifacts(),derivedArtifacts);
 await serve(derivedDeployment,async({origin})=>{
  const replay=await api(origin,'/api/properties',{token:receiptToken,method:'POST',body:receiptInput});
  assert.equal(replay.id,receiptProperty.id,'The original keyed request must replay the same row after the column drop.');
  canonicalNeighborhoods(replay);
  assert.deepEqual(replay.neighborhoodIds,receiptProperty.neighborhoodIds);
 });
 for(let restart=0;restart<2;restart++)await serve({...derivedDeployment,ConnectionStrings__MySql:readOnly.ConnectionStrings__MySql},async({origin})=>{
  const own=(await api(origin,'/api/properties',{token:receiptToken})).find(property=>property.id===receiptProperty.id);
  assert.ok(own);canonicalNeighborhoods(own);
  const publicProperty=(await get(origin,'/api/public/listings/property/'+receiptProperty.publicListingKey)).listing;
  canonicalNeighborhoods(publicProperty);
  for(const property of [own,publicProperty])for(const field of ['neighborhood','neighborhoodIds','neighborhoods'])
   assert.deepEqual(property[field],receiptProperty[field],'Owned and public upgraded labels must retain the original canonical memberships.');
  assert.equal(Object.hasOwn(publicProperty,'addressDetails'),false,'The schema drop must retain public coordinate privacy.');
  assert.equal(derivedNeighborhoodStorage(),derivedAppliedAt);
 });
 assert.deepEqual(locationStorage(),beforeDerivedDrop,'Serving and replay must preserve saved points, relations and immutable creation receipts.');
 assert.equal(receipts(),derivedReceipts);assert.equal(artifacts(),derivedArtifacts);

 // Reconstruct the old message table in the stopped disposable database. A
 // Production deployment must add its independent read state without deleting
 // conversations or using notification read timestamps as evidence.
 const beforeMessageUpgrade=messagesWithoutReadState();assert.ok(beforeMessageUpgrade);
 const acknowledgedMessageNotices=Number(query("SELECT COUNT(*) FROM UserNotifications WHERE Kind='message_received' AND ReadAt IS NOT NULL"));
 // Canonical chats may already have read receipts. Add one independent
 // notification acknowledgement without erasing any existing history.
 query("UPDATE UserNotifications SET ReadAt='2026-12-12 09:00:00.654321' WHERE Kind='message_received' AND ReadAt IS NULL ORDER BY Id LIMIT 1");
 assert.equal(Number(query("SELECT COUNT(*) FROM UserNotifications WHERE Kind='message_received' AND ReadAt IS NOT NULL")),acknowledgedMessageNotices+1,'The upgrade fixture must add one independently acknowledged message notification.');
 const notificationReads=query("SELECT Id,COALESCE(DATE_FORMAT(ReadAt,'%Y-%m-%d %H:%i:%s.%f'),'unread') FROM UserNotifications ORDER BY Id");
 query(`ALTER TABLE Messages DROP INDEX IX_Messages_MatchId_ReadAt_SenderId, DROP COLUMN ReadAt;
  DELETE FROM __OtthonraSchemaVersions WHERE Version='${messageReadVersion}'`);
 await rejectsServing({...derivedDeployment,ConnectionStrings__MySql:readOnly.ConnectionStrings__MySql});
 assert.equal(query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Messages' AND COLUMN_NAME='ReadAt'"),'0','Serving must reject and leave an unapplied read-state migration untouched.');
 const messageDeployment={...production,Database__DeploymentId:'ci-deployment-message-reads',
  Database__DeploymentRequestedAt:timestamp(5000),K_REVISION:'ci-deployment-message-reads'};
 query(`
DELIMITER //
CREATE TRIGGER ci_message_read_receipt_failure BEFORE INSERT ON __OtthonraSchemaVersions FOR EACH ROW
BEGIN
 IF NEW.Version='${messageReadVersion}' THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='CI message read schema receipt fault';
 END IF;
END//
DELIMITER ;
`,{admin:true});
 try{
  await initialize(messageDeployment,{success:false});
  messageReadStorage({receipt:false});
  assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${messageReadVersion}'`),'0','DDL completion cannot substitute for its schema receipt.');
  assert.equal(query("SELECT COUNT(*) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-message-reads'"),'0');
  assert.equal(messagesWithoutReadState(),beforeMessageUpgrade,'An interrupted additive upgrade must preserve every message byte and identity.');
  assert.equal(query('SELECT COUNT(*) FROM Messages WHERE ReadAt IS NOT NULL'),'0','A legacy conversation has no reliable evidence of having been displayed.');
  await rejectsServing({...derivedDeployment,ConnectionStrings__MySql:readOnly.ConnectionStrings__MySql});
 }finally{query('DROP TRIGGER ci_message_read_receipt_failure',{admin:true});}
 await Promise.all([initialize(messageDeployment),initialize(messageDeployment,{port:5001})]);
 const messageAppliedAt=messageReadStorage();
 assert.equal(messagesWithoutReadState(),beforeMessageUpgrade);
 assert.equal(query("SELECT Id,COALESCE(DATE_FORMAT(ReadAt,'%Y-%m-%d %H:%i:%s.%f'),'unread') FROM UserNotifications ORDER BY Id"),notificationReads,'Adding message read state cannot acknowledge notifications.');
 const readMessageId=query('SELECT Id FROM Messages ORDER BY Id LIMIT 1');assert.match(readMessageId,/^[a-f0-9-]{36}$/i);
 query(`UPDATE Messages SET ReadAt='2026-12-12 10:11:12.123456' WHERE Id='${readMessageId}'`);
 const savedReadState=messageReadState();
 await initialize(messageDeployment);
 const messageRepeat={...messageDeployment,Database__DeploymentId:'ci-deployment-message-read-repeat',
  Database__DeploymentRequestedAt:timestamp(6000),K_REVISION:'ci-deployment-message-read-repeat'};
 await initialize(messageRepeat);
 assert.equal(messageReadStorage(),messageAppliedAt,'Repeated migrations must preserve their first applied timestamp.');
 assert.equal(messageReadState(),savedReadState,'A subsequent schema initialization must preserve actual reads and unread rows.');
 const messageReceipts=receipts(),messageArtifacts=artifacts();
 for(let restart=0;restart<2;restart++)await serve({...messageRepeat,ConnectionStrings__MySql:readOnly.ConnectionStrings__MySql},async()=>{
  assert.equal(messageReadState(),savedReadState,'Read-only serving restarts must retain durable conversation read receipts.');
  assert.equal(messagesWithoutReadState(),beforeMessageUpgrade);
 });
 assert.equal(receipts(),messageReceipts);assert.equal(artifacts(),messageArtifacts);
 // Upgrade independent first-view receipts without resetting historical matches,
 // message reads or notification reads. Failed deployment cannot be served.
 const originalMatches=query('SELECT Id,PropertyId,SearchRequestId,CreatedAt FROM Matches ORDER BY Id');assert.ok(originalMatches);
 const originalDecisions=query('SELECT Id,PropertyId,SearchRequestId,ActorKind,ActorUserId,Liked,Charged,CreatedAt,RefundedAt FROM Decisions ORDER BY Id');assert.ok(originalDecisions);
 activityStatisticsStorage();
 // This disposable scenario deliberately reconstructs the pre-impressions
 // schema. Modern fixtures now have real, coherent view history (verified by
 // the fresh fixture/API checks); remove only those rows before dropping their
 // table here. Ordinary initialization must never erase or invent view history.
 query('DELETE FROM SearchImpressions');
 assert.equal(query('SELECT COUNT(*) FROM SearchImpressions'),'0','The legacy reconstruction starts before any search impression was recorded.');
 // A fresh EF schema may use the new BuyerSeenAt composite index for
 // the SearchRequest foreign key. Retain the older supporting index while
 // deliberately reconstructing the legacy table in this disposable database.
 if(query("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Matches' AND INDEX_NAME='IX_Matches_SearchRequestId_ProfileUpgradeFixture'")==='0')
  query('CREATE INDEX IX_Matches_SearchRequestId_ProfileUpgradeFixture ON Matches (SearchRequestId)');
 query(`ALTER TABLE Matches DROP INDEX IX_Matches_PropertyId_SellerSeenAt, DROP INDEX IX_Matches_SearchRequestId_BuyerSeenAt, DROP COLUMN SellerSeenAt, DROP COLUMN BuyerSeenAt;
  ALTER TABLE Decisions DROP INDEX IX_Decisions_SearchStats, DROP COLUMN RecipientSeenAt;
  DROP TABLE SearchImpressions;
  DELETE FROM __OtthonraSchemaVersions WHERE Version IN ('${profileActivityVersion}','${activityStatisticsVersion}')`);
 await rejectsServing({...messageRepeat,ConnectionStrings__MySql:readOnly.ConnectionStrings__MySql});
 assert.equal(query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Matches' AND COLUMN_NAME IN ('SellerSeenAt','BuyerSeenAt')"),'0');
 const activityDeployment={...production,Database__DeploymentId:'ci-deployment-profile-activity',
  Database__DeploymentRequestedAt:timestamp(7000),K_REVISION:'ci-deployment-profile-activity'};
 query(`
DELIMITER //
CREATE TRIGGER ci_profile_activity_receipt_failure BEFORE INSERT ON __OtthonraSchemaVersions FOR EACH ROW
BEGIN
 IF NEW.Version='${profileActivityVersion}' THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='CI profile activity schema receipt fault';
 END IF;
END//
DELIMITER ;
`,{admin:true});
 try{
  await initialize(activityDeployment,{success:false});
  profileActivityStorage({receipt:false});
  activityStatisticsStorage({receipt:false});
  assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${activityStatisticsVersion}'`),'0','Physical DDL cannot replace the completed activity/statistics receipt.');
  assert.equal(query('SELECT COUNT(*) FROM Decisions WHERE RecipientSeenAt IS NOT NULL'),'0','Old requests have no reliable evidence of being displayed.');
  assert.equal(query('SELECT Id,PropertyId,SearchRequestId,ActorKind,ActorUserId,Liked,Charged,CreatedAt,RefundedAt FROM Decisions ORDER BY Id'),originalDecisions);
  assert.equal(query(`SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='${profileActivityVersion}'`),'0');
  assert.equal(query("SELECT COUNT(*) FROM __OtthonraDeploymentInitializations WHERE DeploymentId='ci-deployment-profile-activity'"),'0');
  assert.equal(query('SELECT Id,PropertyId,SearchRequestId,CreatedAt FROM Matches ORDER BY Id'),originalMatches);
  assert.equal(query('SELECT COUNT(*) FROM Matches WHERE SellerSeenAt IS NOT NULL OR BuyerSeenAt IS NOT NULL'),'0','Unknown prior views cannot become invented acknowledgements.');
  await rejectsServing({...messageRepeat,ConnectionStrings__MySql:readOnly.ConnectionStrings__MySql});
 }finally{query('DROP TRIGGER ci_profile_activity_receipt_failure',{admin:true});}
 await Promise.all([initialize(activityDeployment),initialize(activityDeployment,{port:5001})]);
 const activityAppliedAt=profileActivityStorage();
 const statisticsAppliedAt=activityStatisticsStorage();
 const seenDecisionId=query('SELECT Id FROM Decisions WHERE Liked=1 ORDER BY Id LIMIT 1');assert.match(seenDecisionId,/^[a-f0-9-]{36}$/i);
 query(`UPDATE Decisions SET RecipientSeenAt='2026-12-12 11:10:09.123456' WHERE Id='${seenDecisionId}'`);
 const savedIncomingViews=incomingReadState();
 const seenMatchId=query('SELECT Id FROM Matches ORDER BY Id LIMIT 1');assert.match(seenMatchId,/^[a-f0-9-]{36}$/i);
 query(`UPDATE Matches SET SellerSeenAt='2026-12-12 11:12:13.123456' WHERE Id='${seenMatchId}'`);
 const savedViews=matchViewsState();
 await initialize(activityDeployment);
 assert.equal(profileActivityStorage(),activityAppliedAt);
 assert.equal(activityStatisticsStorage(),statisticsAppliedAt);assert.equal(incomingReadState(),savedIncomingViews);
 assert.equal(matchViewsState(),savedViews,'Repeated deployment must preserve separate recipient first views.');
 assert.equal(messageReadState(),savedReadState);assert.equal(query('SELECT Id,PropertyId,SearchRequestId,CreatedAt FROM Matches ORDER BY Id'),originalMatches);
 const activityReceipts=receipts(),activityArtifacts=artifacts();
 await serve({...activityDeployment,ConnectionStrings__MySql:readOnly.ConnectionStrings__MySql},async()=>{
  assert.equal(matchViewsState(),savedViews);assert.equal(messageReadState(),savedReadState);
  assert.equal(incomingReadState(),savedIncomingViews);assert.equal(activityStatisticsStorage(),statisticsAppliedAt);
 });
 assert.equal(receipts(),activityReceipts);assert.equal(artifacts(),activityArtifacts);
 // Reproduce an earlier partial migration: all4308 rows and the source hash
 // are current, but the unified-storage marker is absent and one valid polygon
 // contains unrelated geometry. The next explicit local initialization must
 // rebuild from the packaged source instead of accepting a count-only check.
 const local=settings('ci-deployment-c',2000,{Database__InitializationMode:'',Database__Initialize:'true'});
 const quarter=query("SELECT Id FROM MatchingLocationAreas WHERE Kind='neighborhood' ORDER BY Id LIMIT 1");
 assert.match(quarter,/^neighborhood:[a-f0-9]{24}$/);
 const boundarySignature=()=>query(`SELECT SHA2(CONCAT_WS('|',HEX(ST_AsWKB(Boundary)),West,South,East,North),256) FROM MatchingLocationAreas WHERE Id='${quarter}'`);
 const originalBoundary=boundarySignature();assert.match(originalBoundary,/^[a-f0-9]{64}$/);
 const originalPropertyReceipt=query(`SELECT CreationRequestId,CreationRequestHash FROM Properties WHERE Id='${receiptProperty.id}'`);
 query(`ALTER TABLE Properties DROP CHECK CK_Properties_ConstructionYear;
  ALTER TABLE Properties ADD COLUMN ConstructionAge varchar(255) NOT NULL DEFAULT '';
  UPDATE Properties SET ConstructionYear=NULL,ConstructionYearExact=0,ConstructionAge='31–40 év közötti' WHERE Id='${receiptProperty.id}';
  DELETE FROM __OtthonraSchemaVersions WHERE Version='${constructionYearVersion}'`);
 const originalSearchReceipt=query(`SELECT CreationRequestId,CreationRequestHash FROM SearchRequests WHERE Id='${receiptSearch.id}'`);
 assert.match(originalSearchReceipt,/^[a-f0-9-]{36}\t[A-F0-9]{64}$/i);
 query(`ALTER TABLE SearchRequests DROP CHECK CK_SearchRequests_WholeRoomBounds;
  UPDATE SearchRequests SET MinRooms=2.5 WHERE Id='${receiptSearch.id}';
  DELETE FROM __OtthonraSchemaVersions WHERE Version='${wholeSearchRoomsVersion}'`);
 query(`START TRANSACTION;
  UPDATE MatchingLocationAreas SET Boundary=ST_GeomFromText('POLYGON((19 47,19.01 47,19.01 47.01,19 47.01,19 47))',4326,'axis-order=long-lat'),
    West=19,South=47,East=19.01,North=47.01 WHERE Id='${quarter}';
  DELETE FROM __OtthonraSchemaVersions WHERE Version='20261129-unified-neighborhood-geometries';
  COMMIT`);
 assert.notEqual(boundarySignature(),originalBoundary,'The partial-migration fixture must actually alter a boundary.');
 assert.equal(query("SELECT COUNT(*) FROM MatchingLocationAreas WHERE Kind='neighborhood'"),'4308');
 await serve(local,async({origin})=>{
  constructionYearStorage();
  assert.equal(Number(query(`SELECT ConstructionYear FROM Properties WHERE Id='${receiptProperty.id}'`)),new Date().getUTCFullYear()-35,'Legacy age categories become approximate representative years once.');
  assert.equal(query(`SELECT ConstructionYearExact FROM Properties WHERE Id='${receiptProperty.id}'`),'0');
  assert.equal(query(`SELECT CreationRequestId,CreationRequestHash FROM Properties WHERE Id='${receiptProperty.id}'`),originalPropertyReceipt,'Year migration retains the original frozen receipt.');
  const yearReplay=await api(origin,'/api/properties',{token:receiptToken,method:'POST',body:receiptInput});
  assert.equal(yearReplay.id,receiptProperty.id);assert.equal(yearReplay.constructionYear,new Date().getUTCFullYear()-35);
  wholeSearchRoomStorage();
  assert.equal(Number(query(`SELECT MinRooms FROM SearchRequests WHERE Id='${receiptSearch.id}'`)),3,'Explicit TEST initialization must ceil the legacy bound once.');
  assert.equal(query(`SELECT CreationRequestId,CreationRequestHash FROM SearchRequests WHERE Id='${receiptSearch.id}'`),originalSearchReceipt,'A numeric schema upgrade must retain the original creation fingerprint.');
  const replay=await api(origin,'/api/searches',{token:receiptToken,method:'POST',body:searchReceiptInput});
  assert.equal(replay.id,receiptSearch.id);assert.equal(replay.minRooms,3,'A receipt-first replay returns the upgraded row without resetting its bound.');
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
  assert.equal(sentinel(),`${[anna.lastName,anna.firstName].filter(Boolean).join(' ')}\t${anna.startingCredits??100}`,'Recovery must restore actual fixture content, not only the expected table counts.');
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
 console.log('Deployment initialization passed: concurrent exactly-once completion, read-only serving/restarts, immutable receipts, mismatch failures, new-deployment reset, retry/old-deployment safety, Production seed guards, legacy reconsideration-CHECK upgrade without receipt changes, legacy neighborhood-column removal with preserved points/memberships/keyed retries, additive message-read upgrade with interrupted receipt/restart preservation, canonical geometry repair and durable same-revision TEST migration recovery.');
}finally{
 await Promise.allSettled([...children].map(stop));
 if(readUserCreated)query(`DROP USER '${readUser}'@'%'`,{admin:true});
}
