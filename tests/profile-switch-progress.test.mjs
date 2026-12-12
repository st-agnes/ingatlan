/** Deterministic lifecycle checks: timers never delay profile activation. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const source=await fs.readFile(new URL('../dist/app.js',import.meta.url),'utf8');
const lifecycle=source.slice(source.indexOf('let activeProfileProgress='),source.indexOf('function cancelWorkspaceRead('));
const snapshot=(id='first',userId='viewer')=>({user:{id:userId},active:id?{kind:'search',id}:{kind:'search',id:null}});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function harness(initial=snapshot()){
 let now=1000,serial=0;const timers=new Map(),elements=new Map(),children=[],calls=[];
 const ctx=vm.createContext({model:{activate:async(kind,id)=>{calls.push({kind,id});return {kind,id};}},state:initial,session:'session-a',
  Date:{now:()=>now},setTimeout:(callback,delay)=>{const id=++serial;timers.set(id,{callback,due:now+delay,delay});return id;},clearTimeout:id=>timers.delete(id),
  onboardingSessionKey:()=>ctx.session,sameActive:(a,b)=>(!a?.id&&!b?.id)||(a?.kind===b?.kind&&a?.id===b?.id),
  document:{getElementById:id=>elements.get(id)||null,createElement:()=>({hidden:true,attributes:{},setAttribute(name,value){this.attributes[name]=value;}}),body:{appendChild:node=>{children.push(node);elements.set(node.id,node);}}}
 });
 vm.runInContext(lifecycle+';globalThis.progressTest={activateProfile,observeActiveProfile,clearActiveProfileProgress,syncActiveProfileProgressSession,get current(){return activeProfileProgress;},get observation(){return activeProfileObservation;}};',ctx);
 const api=ctx.progressTest;api.observeActiveProfile(initial);
 return {ctx,api,calls,children,timers,get status(){return elements.get('active-profile-progress');},advance(ms){now+=ms;for(const [id,timer] of [...timers])if(timer.due<=now){timers.delete(id);timer.callback();}}};
}

test('switch progress is a polite nonmodal status and pending requests outlive its minimum duration',async()=>{
 const h=harness(),write=deferred();h.ctx.model.activate=()=>write.promise;
 const pending=h.api.activateProfile('property','next');
 assert.equal(h.status.hidden,false);assert.equal(h.status.textContent,'Most átváltjuk az aktív profilt…');
 assert.deepEqual(h.status.attributes,{role:'status','aria-live':'polite','aria-atomic':'true'});assert.equal(h.children.length,1);
 assert.equal(h.timers.size,0,'An unresolved request has no dismissal timer');h.advance(15000);assert.equal(h.status.hidden,false);
 write.resolve('acknowledged');assert.equal(await pending,'acknowledged');assert.equal(h.status.hidden,false);h.advance(0);assert.equal(h.status.hidden,true);
});

test('a fast activation resolves immediately while a separate timer keeps its status visible for 2.2 seconds',async()=>{
 const h=harness();await h.api.activateProfile('search','next');assert.deepEqual(h.calls,[{kind:'search',id:'next'}]);
 assert.equal(h.status.hidden,false);assert.equal([...h.timers.values()][0].delay,2200);
 h.advance(2199);assert.equal(h.status.hidden,false);h.advance(1);assert.equal(h.status.hidden,true);
});

test('selecting the already active profile has no progress, including a fresh authoritative snapshot',async()=>{
 const h=harness();await h.api.activateProfile('search','first');assert.equal(h.status,undefined);assert.equal(h.timers.size,0);
 await h.api.activateProfile('search','newest',{snapshot:snapshot('newest')});assert.equal(h.status,undefined);assert.equal(h.calls.length,2);
});

test('failure dismisses pending progress and preserves the acknowledged active profile',async()=>{
 const h=harness(),write=deferred();h.ctx.model.activate=()=>write.promise;const pending=h.api.activateProfile('search','next');
 write.reject(new Error('Activation failed'));await assert.rejects(pending,/Activation failed/);assert.equal(h.status.hidden,true);assert.equal(h.timers.size,0);assert.equal(h.api.observation.active.id,'first');
});

test('observed changes cover external switches and the first profile after an empty authenticated baseline',()=>{
 for(const initial of ['first',null]){
  const h=harness(snapshot(initial));assert.equal(h.status,undefined,'Loading the initial active profile never announces a switch');
  h.api.observeActiveProfile(snapshot('external'));assert.equal(h.status.hidden,false);assert.equal(h.api.current.pending,false);
  const current=h.api.current;h.api.observeActiveProfile(snapshot('external'));assert.equal(h.api.current,current,'An unchanged refresh cannot restart the status');
  h.advance(2200);assert.equal(h.status.hidden,true);
 }
});

test('an acknowledged explicit switch and its refresh share one announcement and dismissal timer',async()=>{
 const h=harness();await h.api.activateProfile('search','next');const progress=h.api.current,timer=[...h.timers.keys()][0];
 h.advance(500);h.api.observeActiveProfile(snapshot('next'));assert.equal(h.api.current,progress);assert.deepEqual([...h.timers.keys()],[timer]);
 h.advance(1700);assert.equal(h.status.hidden,true);
});

test('a refresh acknowledging a pending write cannot dismiss the status before the write settles',async()=>{
 const h=harness(),write=deferred();h.ctx.model.activate=()=>write.promise;const pending=h.api.activateProfile('search','next'),progress=h.api.current;
 h.api.observeActiveProfile(snapshot('next'));assert.equal(h.api.current,progress);assert.equal(h.timers.size,0);h.advance(10000);assert.equal(h.status.hidden,false);
 write.resolve();await pending;h.advance(0);assert.equal(h.status.hidden,true);
});

test('session replacement clears progress and old requests cannot announce or dismiss a new account switch',async()=>{
 const h=harness(),oldWrite=deferred();h.ctx.model.activate=()=>oldWrite.promise;const old=h.api.activateProfile('search','old-target');
 h.ctx.session='session-b';h.api.syncActiveProfileProgressSession();assert.equal(h.status.hidden,true);assert.equal(h.api.observation,null);
 h.api.observeActiveProfile(snapshot('new-first','other-viewer'));h.ctx.model.activate=async()=>{};await h.api.activateProfile('search','new-target');const current=h.api.current;
 oldWrite.resolve();await old;assert.equal(h.api.current,current);assert.equal(h.status.hidden,false);assert.equal(h.api.observation.active.id,'new-target');
 h.advance(2200);assert.equal(h.status.hidden,true);
});

test('stale scoped calls and stale snapshots do not activate or announce a previous account',async()=>{
 const h=harness(),owner=h.ctx.model;h.ctx.session='session-b';
 await assert.rejects(h.api.activateProfile('search','old-target',{owner,session:'session-a'}),error=>error.code==='API_READ_CANCELLED');
 h.api.observeActiveProfile(snapshot('old-target'),owner,'session-a');assert.equal(h.calls.length,0);assert.equal(h.status,undefined);
});

test('a different authenticated user establishes a fresh baseline and logout clears its timer',async()=>{
 const h=harness();await h.api.activateProfile('search','next');h.api.observeActiveProfile(snapshot('other-first','other-viewer'));
 assert.equal(h.status.hidden,true);assert.equal(h.api.observation.userId,'other-viewer');assert.equal(h.timers.size,0);
 await h.api.activateProfile('search','other-next');h.api.clearActiveProfileProgress({resetObservation:true});assert.equal(h.status.hidden,true);assert.equal(h.api.observation,null);assert.equal(h.timers.size,0);
});
