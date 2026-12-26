/** Deterministic lifecycle checks: the progress dialog never delays profile activation. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {hasRoomParameters} from '../dist/commercial-attributes.js';

const source=await fs.readFile(new URL('../dist/app.js',import.meta.url),'utf8');
const lifecycle=source.slice(source.indexOf('let activeProfileProgress='),source.indexOf('function cancelWorkspaceRead('));
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const decode=value=>String(value??'').replace(/&(amp|lt|gt|quot|#39);/g,(_match,name)=>({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"}[name]));
const search=(id,title,ownerId='viewer')=>({kind:'search',id,ownerId,title,locations:['Debrecen'],maxPrice:90,minArea:55,maxArea:80,minRooms:2});
const property=(id='next-property',title='Saját házam')=>({kind:'property',id,ownerId:'viewer',title,type:'Ház',location:'Debrecen',city:'Debrecen',price:79.5,area:72,rooms:3,images:['/assets/my-house.jpg']});
const snapshot=(id='first',userId='viewer')=>({user:{id:userId},active:id?{kind:'search',id}:{kind:'search',id:null},searches:[search('first','Kertvárosi otthon',userId),search('next','Másik keresésem',userId),search('external','Külső váltás keresése',userId)],properties:[property()]});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};

// A small connected DOM, including capture listeners and focus, keeps these
// checks sensitive to accidentally replacing a live editor or leaking keys.
function documentHarness(){
 const listeners=new Map(),focusEvents=[];
 const document={listeners,focusEvents,activeElement:null};
 function matches(node,selector){
  if(!node?.tagName)return false;
  const parts=selector.trim().split(/\s+/),last=parts.pop();
  const simple=(element,part)=>{
   if(!element?.tagName)return false;
   const tag=part.match(/^[a-z][\w-]*/i)?.[0];if(tag&&element.tagName.toLowerCase()!==tag.toLowerCase())return false;
   for(const id of part.matchAll(/#([\w-]+)/g))if(element.id!==id[1])return false;
   for(const cls of part.matchAll(/\.([\w-]+)/g))if(!element.classList.contains(cls[1]))return false;
   for(const attr of part.matchAll(/\[([\w-]+)(?:=["']?([^\]"']*)["']?)?\]/g)){if(!element.hasAttribute(attr[1]))return false;if(attr[2]!==undefined&&element.getAttribute(attr[1])!==attr[2])return false;}
   return true;
  };
  if(!simple(node,last))return false;
  let parent=node.parentElement;
  while(parts.length){const part=parts.pop();while(parent&&!simple(parent,part))parent=parent.parentElement;if(!parent)return false;parent=parent.parentElement;}
  return true;
 }
 function element(tagName='div'){
  const node={tagName:tagName.toUpperCase(),children:[],parentElement:null,attributes:{},hidden:false,disabled:false,style:{},dataset:{},_html:null,_text:'',
   get id(){return this.attributes.id||'';},set id(value){this.attributes.id=value;},
   get className(){return this.attributes.class||'';},set className(value){this.attributes.class=value;},
   get isConnected(){return this===document.body||!!this.parentElement?.isConnected;},
   get offsetParent(){return this.hidden?null:this.parentElement;},
   get textContent(){return this._text+this.children.map(child=>child.textContent).join('');},set textContent(value){this._text=String(value);this._html=esc(value);this.children=[];},
   get innerHTML(){return this._html??esc(this._text)+this.children.map(child=>`<${child.tagName.toLowerCase()}${Object.entries(child.attributes).map(([name,value])=>` ${name}="${esc(value)}"`).join('')}>${child.innerHTML}</${child.tagName.toLowerCase()}>`).join('');},set innerHTML(value){
    this._html=String(value);this._text='';for(const child of this.children)child.parentElement=null;this.children=[];const stack=[this];
    for(const token of String(value).matchAll(/<\/[^>]+>|<([a-z][\w-]*)([^>]*)>|([^<]+)/gi)){
     if(token[0].startsWith('</')){if(stack.length>1)stack.pop();continue;}
     if(!token[1]){stack.at(-1)._text+=decode(token[3]||'');continue;}
     const child=element(token[1]);for(const attr of token[2].matchAll(/([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g))child.setAttribute(attr[1],decode(attr[2]??attr[3]??attr[4]??''));stack.at(-1).appendChild(child);
     if(!['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr'].includes(token[1].toLowerCase())&&!token[0].endsWith('/>'))stack.push(child);
    }
   },
   setAttribute(name,value){this.attributes[name]=String(value);if(name==='hidden')this.hidden=true;if(name==='disabled')this.disabled=true;if(name.startsWith('data-'))this.dataset[name.slice(5).replace(/-([a-z])/g,(_m,c)=>c.toUpperCase())]=String(value);},
   getAttribute(name){return this.attributes[name]??null;},hasAttribute(name){return Object.hasOwn(this.attributes,name);},removeAttribute(name){delete this.attributes[name];if(name==='hidden')this.hidden=false;},
   appendChild(child){child.parentElement=this;this.children.push(child);return child;},
   remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null;},
   contains(child){return this===child||this.children.some(item=>item.contains(child));},
   matches(selector){return selector.split(',').some(part=>matches(this,part));},
   closest(selector){let current=this;while(current){if(current.matches(selector))return current;current=current.parentElement;}return null;},
   querySelectorAll(selector){const result=[];for(const child of this.children){if(child.matches(selector))result.push(child);result.push(...child.querySelectorAll(selector));}return result;},
   querySelector(selector){return this.querySelectorAll(selector)[0]||null;},
   focus(){document.activeElement=this;focusEvents.push(this);document.dispatch('focusin',{target:this});},
   addEventListener(){},removeEventListener(){}
  };
  node.classList={contains:name=>node.className.split(/\s+/).includes(name),add:(...names)=>{node.className=[...new Set([...node.className.split(/\s+/).filter(Boolean),...names])].join(' ');},remove:(...names)=>{node.className=node.className.split(/\s+/).filter(name=>!names.includes(name)).join(' ');},toggle:(name,force)=>{const enabled=force??!node.classList.contains(name);if(enabled)node.classList.add(name);else node.classList.remove(name);return enabled;}};
  return node;
 }
 document.createElement=element;document.body=element('body');document.activeElement=document.body;
 document.getElementById=id=>document.body.id===id?document.body:document.body.querySelector('#'+id);
 document.querySelector=selector=>document.body.querySelector(selector);document.querySelectorAll=selector=>document.body.querySelectorAll(selector);
 document.addEventListener=(name,callback,options)=>{const rows=listeners.get(name)||[];rows.push({callback,capture:options===true||options?.capture===true});listeners.set(name,rows);};
 document.removeEventListener=(name,callback)=>listeners.set(name,(listeners.get(name)||[]).filter(row=>row.callback!==callback));
 document.dispatch=(type,properties={})=>{const event={type,target:document.body,defaultPrevented:false,stopped:false,immediateStopped:false,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},stopImmediatePropagation(){this.stopped=true;this.immediateStopped=true;},...properties};for(const row of [...(listeners.get(type)||[])].sort((a,b)=>Number(b.capture)-Number(a.capture))){row.callback(event);if(event.immediateStopped)break;}return event;};
 return document;
}
function harness(initial=snapshot()){
 let now=1000,serial=0;const timers=new Map(),calls=[],document=documentHarness();
 const app=document.createElement('main');app.id='app';app.setAttribute('tabindex','-1');document.body.appendChild(app);
 const modalRoot=document.createElement('div');modalRoot.id='modal-root';document.body.appendChild(modalRoot);
 const ctx=vm.createContext({model:{activate:async(kind,id)=>{calls.push({kind,id});return {kind,id};}},state:initial,session:'session-a',landingSessionSnapshot:null,pendingOnboardingCreated:null,pendingOnboardingEntity:null,listingProfilePicker:null,publicListingView:null,activityPagingCancellations:0,cancelActivityPaging:()=>{ctx.activityPagingCancellations++;},
  Date:{now:()=>now},setTimeout:(callback,delay)=>{const id=++serial;timers.set(id,{callback,due:now+delay,delay});return id;},clearTimeout:id=>timers.delete(id),
  onboardingSessionKey:()=>ctx.session,sameActive:(a,b)=>(!a?.id&&!b?.id)||(a?.kind===b?.kind&&a?.id===b?.id),
  hasRoomParameters,document,window:{matchMedia:()=>({matches:false})},esc,icon:name=>`<svg data-icon="${name}" aria-hidden="true"></svg>`,num:value=>new Intl.NumberFormat('hu-HU',{maximumFractionDigits:1}).format(value||0),photo:entity=>entity?.images?.[0]||'/assets/living.jpg',rangeLabel:(min,max,unit)=>`${min??''}${min!==null&&min!==undefined&&max!==null&&max!==undefined?'–':''}${max??''} ${unit}`,roomLabel:item=>`${item.rooms??item.fullRooms??0} szoba`,locationLabel:entity=>entity?.city||entity?.location||entity?.locations?.join(', ')||'',entityLocations:entity=>(entity?.locations||[]).map(label=>({label})),locationSummary:entity=>esc(entity?.city||entity?.location||entity?.locations?.join(', ')||'')
 });
 vm.runInContext(lifecycle+';globalThis.progressTest={activateProfile,observeActiveProfile,clearActiveProfileProgress,syncActiveProfileProgressSession,get current(){return activeProfileProgress;},get observation(){return activeProfileObservation;}};',ctx);
 const api=ctx.progressTest;api.observeActiveProfile(initial);
 return {ctx,api,calls,document,app,modalRoot,timers,get status(){return document.getElementById('active-profile-progress');},get dialog(){const root=document.getElementById('active-profile-progress');return root?.getAttribute('role')==='dialog'?root:root?.querySelector('[role="dialog"]');},advance(ms){now+=ms;for(const [id,timer] of [...timers])if(timer.due<=now){timers.delete(id);timer.callback();}},dispatch:(...args)=>document.dispatch(...args)};
}
const complete=h=>h.status?.classList.contains('is-complete')||!!h.status?.querySelector('.is-complete');
const card=(h,side)=>h.status?.querySelector(`[data-profile-side="${side}"]`);

test('switch progress is a titled modal dialog whose pending request survives any display duration',async()=>{
 const h=harness(),write=deferred();h.ctx.model.activate=()=>write.promise;
 const pending=h.api.activateProfile('property','next-property');
 assert.equal(h.status.hidden,false);assert.equal(h.dialog.getAttribute('role'),'dialog');assert.equal(h.dialog.getAttribute('aria-modal'),'true');
 assert.equal(h.dialog.getAttribute('aria-labelledby'),'active-profile-progress-title');assert.ok(h.document.getElementById('active-profile-progress-title')?.textContent);
 assert.equal(h.status.parentElement,h.document.body);assert.equal(h.status.querySelectorAll('button').length,0,'The progress dialog has no dismissal action');
 assert.ok(h.status.querySelector('[role="status"]')||h.status.getAttribute('aria-live'),'Assistive technology receives the progress announcement');
 assert.ok(card(h,'old'));assert.ok(card(h,'new'));assert.equal(complete(h),false,'The new profile cannot look activated before the server acknowledges it');
 assert.equal(h.document.getElementById('active-profile-progress-title').textContent,'Átváltjuk az aktív profilodat');
 assert.match(h.document.getElementById('active-profile-progress-status').textContent,/Most átváltjuk/);assert.doesNotMatch(h.status.innerHTML,/Ezt a profilt aktiváljuk|átváltottuk/);
 assert.equal(h.timers.size,0,'An unresolved request has no dismissal timer');h.advance(15000);assert.equal(h.status.hidden,false);assert.equal(complete(h),false);
 write.resolve('acknowledged');assert.equal(await pending,'acknowledged');assert.equal(h.status.hidden,false);assert.equal(complete(h),true);
 assert.equal(h.document.getElementById('active-profile-progress-status').innerHTML,'<strong>Ezt a profilt aktiváljuk.</strong>');assert.doesNotMatch(h.status.innerHTML,/átváltottuk/);
 assert.equal([...h.timers.values()][0].delay,2200,'A slow request still gets the entire visible transition after acknowledgement');h.advance(2199);assert.equal(h.status.hidden,false);h.advance(1);assert.equal(h.status.hidden,true);
});

test('a fast activation resolves immediately while a separate timer keeps its dialog visible for 2.2 seconds',async()=>{
 const h=harness();await h.api.activateProfile('search','next');assert.deepEqual(h.calls,[{kind:'search',id:'next'}]);
 assert.equal(h.status.hidden,false);assert.equal(complete(h),true);assert.equal([...h.timers.values()][0].delay,2200);
 h.advance(2199);assert.equal(h.status.hidden,false);h.advance(1);assert.equal(h.status.hidden,true);
});

test('switching profiles retires activity paging before the activation request while selecting the current profile does not',async()=>{
 const h=harness(),order=[];
 h.ctx.cancelActivityPaging=()=>{h.ctx.activityPagingCancellations++;order.push('cancel');};
 h.ctx.model.activate=async()=>{order.push('activate');};
 await h.api.activateProfile('property','next-property');
 assert.deepEqual(order,['cancel','activate']);assert.equal(h.ctx.activityPagingCancellations,1);
 await h.api.activateProfile('property','next-property');
 assert.deepEqual(order,['cancel','activate','activate']);assert.equal(h.ctx.activityPagingCancellations,1);
});

test('selecting the already active profile has no progress, including a fresh authoritative snapshot',async()=>{
 const h=harness();await h.api.activateProfile('search','first');assert.equal(h.status,null);assert.equal(h.timers.size,0);
 await h.api.activateProfile('search','newest',{snapshot:snapshot('newest')});assert.equal(h.status,null);assert.equal(h.calls.length,2);
});

test('failure dismisses pending progress without claiming success or replacing the acknowledged profile',async()=>{
 const h=harness(),write=deferred();h.ctx.model.activate=()=>write.promise;const pending=h.api.activateProfile('search','next');
 assert.equal(complete(h),false);write.reject(new Error('Activation failed'));await assert.rejects(pending,/Activation failed/);
 assert.equal(h.status.hidden,true);assert.equal(h.timers.size,0);assert.equal(h.api.observation.active.id,'first');
});

test('observed external switches announce a real previous profile once',()=>{
 const h=harness();assert.equal(h.status,null,'Loading the initial active profile never announces a switch');
 h.api.observeActiveProfile(snapshot('external'));assert.equal(h.status.hidden,false);assert.equal(h.api.current.pending,false);assert.equal(complete(h),true);
 const current=h.api.current;h.api.observeActiveProfile(snapshot('external'));assert.equal(h.api.current,current,'An unchanged refresh cannot restart the dialog');
 h.advance(2200);assert.equal(h.status.hidden,true);
});

test('first activation and observed empty-to-active changes never show switching progress',async()=>{
 for(const active of [null,undefined,{kind:'search',id:null},{kind:'search'}]){
  const initial={...snapshot(),active},h=harness(initial),write=deferred();h.ctx.model.activate=()=>{h.calls.push({kind:'property',id:'next-property'});return write.promise;};
  const pending=h.api.activateProfile('property','next-property');assert.equal(h.status,null);assert.equal(h.document.body.style.overflow,undefined);assert.equal(h.timers.size,0);
  h.api.observeActiveProfile({...initial,active:{kind:'property',id:'next-property'}});assert.equal(h.status,null,'A refresh observing the first activation remains silent while its write is pending');
  write.resolve('acknowledged');assert.equal(await pending,'acknowledged');assert.deepEqual(h.calls,[{kind:'property',id:'next-property'}]);assert.equal(h.status,null);assert.equal(h.api.observation.active.id,'next-property');
  const external=harness(initial);external.ctx.state=snapshot();external.api.observeActiveProfile(snapshot('external'));assert.equal(external.status,null,'A previous empty observed profile wins over stale cached active state');assert.equal(external.api.observation.active.id,'external');
 }
 const h=harness();h.api.observeActiveProfile(snapshot(null));assert.equal(h.status.hidden,false,'Removing a real active profile remains a switch');h.advance(2200);
 h.ctx.state=snapshot();await h.api.activateProfile('search','next');assert.equal(h.status.hidden,true,'Explicit activation after a null observation cannot borrow the stale cached active profile');assert.equal(h.api.observation.active.id,'next');
});

test('an acknowledged explicit switch and its refresh share one dialog and dismissal timer',async()=>{
 const h=harness();await h.api.activateProfile('search','next');const progress=h.api.current,timer=[...h.timers.keys()][0];
 h.advance(500);h.api.observeActiveProfile(snapshot('next'));assert.equal(h.api.current,progress);assert.deepEqual([...h.timers.keys()],[timer]);
 h.advance(1700);assert.equal(h.status.hidden,true);
});

test('a refresh acknowledging a pending write cannot begin the animation or dismiss it before the write settles',async()=>{
 const h=harness(),write=deferred();h.ctx.model.activate=()=>write.promise;const pending=h.api.activateProfile('search','next'),progress=h.api.current;
 h.api.observeActiveProfile(snapshot('next'));assert.equal(h.api.current,progress);assert.equal(h.timers.size,0);assert.equal(complete(h),false);h.advance(10000);assert.equal(h.status.hidden,false);
 write.resolve();await pending;assert.equal(complete(h),true);h.advance(2199);assert.equal(h.status.hidden,false);h.advance(1);assert.equal(h.status.hidden,true);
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
 h.api.observeActiveProfile(snapshot('old-target'),owner,'session-a');assert.equal(h.calls.length,0);assert.equal(h.status,null);
});

test('a different authenticated user establishes a fresh baseline and logout clears its timer',async()=>{
 const h=harness();await h.api.activateProfile('search','next');h.api.observeActiveProfile(snapshot('other-first','other-viewer'));
 assert.equal(h.status.hidden,true);assert.equal(h.api.observation.userId,'other-viewer');assert.equal(h.timers.size,0);
 await h.api.activateProfile('search','other-next');h.api.clearActiveProfileProgress({resetObservation:true});assert.equal(h.status.hidden,true);assert.equal(h.api.observation,null);assert.equal(h.timers.size,0);
});

test('both profile cards preserve independent snapshots and show escaped own facts and a property thumbnail',async()=>{
 const initial=snapshot(),next=initial.properties[0];initial.searches[0].title='Régi <keresés> & név';next.title='Új "ingatlan" <otthon>';next.images=['/assets/own.jpg?name="quoted"'];
 const h=harness(initial),write=deferred();h.ctx.model.activate=()=>write.promise;const pending=h.api.activateProfile('property',next.id);
 const oldHtml=card(h,'old').innerHTML,newHtml=card(h,'new').innerHTML;
 assert.match(oldHtml,/Régi &lt;keresés&gt; &amp; név/);assert.match(newHtml,/Új &quot;ingatlan&quot; &lt;otthon&gt;/);
 assert.match(oldHtml,/Debrecen/);assert.match(newHtml,/72/);assert.match(newHtml,/79,5/);assert.match(newHtml,/<img\b[^>]*src="\/assets\/own.jpg\?name=&quot;quoted&quot;"/);
 assert.match(oldHtml,/data-icon="search"/);assert.match(newHtml,/data-icon="home"|data-icon="building"/);
 initial.searches[0].title='Overwritten old title';next.title='Overwritten new title';next.images[0]='/assets/overwritten.jpg';h.ctx.state=snapshot('next');
 write.resolve();await pending;
 assert.equal(card(h,'old').innerHTML,oldHtml,'Old facts are captured before activation overwrites application state');assert.equal(card(h,'new').innerHTML,newHtml,'The animation does not read mutable profile objects later');
});

test('an external refresh uses the previous own mini snapshot after state and source objects have changed',()=>{
 const first=snapshot(),h=harness(first);first.searches[0].title='Changed after observation';const next=snapshot('external');next.searches.find(item=>item.id==='external').title='Az új külső profil';h.ctx.state=next;
 h.api.observeActiveProfile(next);
 assert.match(card(h,'old').innerHTML,/Kertvárosi otthon/);assert.doesNotMatch(card(h,'old').innerHTML,/Changed after observation/);assert.match(card(h,'new').innerHTML,/Az új külső profil/);
});

test('deleted active-profile transitions have readable cards without borrowing a foreign listing',()=>{
 const h=harness(),next=snapshot('external');next.searches=[];h.ctx.feed=[{...search('external','Foreign private title','someone-else'),maxPrice:987654321}];
 h.ctx.state=next;h.api.observeActiveProfile(next);
 assert.ok(card(h,'old').textContent.trim());assert.ok(card(h,'new').textContent.trim());assert.doesNotMatch(h.status.innerHTML,/Foreign private title|987654321/);
 h.advance(2200);h.api.observeActiveProfile(snapshot(null));assert.ok(card(h,'new').textContent.trim());assert.equal(h.status.hidden,false);
});

test('the dialog traps focus, Escape and Tab while preserving the working editor and restores its field',async()=>{
 const h=harness();h.modalRoot.innerHTML='<section class="modal"><input id="working-field"><button data-action="close">Mégse</button></section>';
 const modal=h.modalRoot.querySelector('.modal'),field=h.document.getElementById('working-field');field.value='Megőrzött szöveg';field.focus();let underlyingKeys=0,underlyingClicks=0;
 h.document.addEventListener('keydown',()=>underlyingKeys++);h.document.addEventListener('click',()=>underlyingClicks++);
 await h.api.activateProfile('search','next');assert.equal(h.modalRoot.querySelector('.modal'),modal);assert.equal(field.value,'Megőrzött szöveg');assert.equal(h.document.activeElement,h.dialog);
 for(const key of ['Escape','Tab','ArrowLeft','ArrowRight']){const event=h.dispatch('keydown',{key,target:h.document.activeElement});assert.equal(event.defaultPrevented,true,key);assert.equal(h.status.hidden,false);}
 assert.equal(underlyingKeys,0,'Discovery and underlying modal keyboard handlers cannot see progress keys');
 field.focus();assert.equal(h.document.activeElement,h.dialog,'Programmatic focus cannot escape into the mounted editor');
 const event=h.dispatch('click',{target:h.modalRoot.querySelector('button')});assert.equal(event.defaultPrevented,true);assert.equal(underlyingClicks,0);assert.equal(h.modalRoot.querySelector('.modal'),modal);
 h.advance(2200);assert.equal(h.status.hidden,true);assert.equal(h.document.activeElement,field);assert.equal(field.value,'Megőrzött szöveg');
 h.dispatch('keydown',{key:'ArrowRight',target:field});assert.equal(underlyingKeys,1,'Background handlers resume after dismissal');
});

test('a failed activation immediately restores focus and explicit logout remains possible while pending',async()=>{
 const h=harness(),field=h.document.createElement('input');h.app.appendChild(field);field.focus();const write=deferred();h.ctx.model.activate=()=>write.promise;const pending=h.api.activateProfile('search','next');
 const logout=h.document.createElement('button');logout.setAttribute('data-action','disconnect');h.app.appendChild(logout);const click=h.dispatch('click',{target:logout});assert.equal(click.defaultPrevented,false,'Only the explicit session-ending action bypasses the interaction guard');
 write.reject(new Error('Failed'));await assert.rejects(pending,/Failed/);assert.equal(h.status.hidden,true);assert.equal(h.document.activeElement,field);
});

test('dismissal moves focus to a current connected surface if navigation removed the original field',async()=>{
 const h=harness(),field=h.document.createElement('input');h.app.appendChild(field);field.focus();await h.api.activateProfile('search','next');field.remove();h.advance(2200);
 assert.equal(h.status.hidden,true);assert.ok(h.document.activeElement?.isConnected);assert.equal(h.status.contains(h.document.activeElement),false,'Focus cannot remain in the hidden dialog');
});

test('newly saved own profiles can supply their cards without another state read',async()=>{
 for(const source of ['provided','pending-created','landing']){
  const initial=snapshot(),created={...property('created-property','Frissen mentett házam'),price:63};initial.properties=[];const h=harness(initial);
  h.ctx.model.getState=()=>{throw new Error('Progress must not fetch another state');};
  const options={};
  if(source==='provided')options.profile=created;
  if(source==='pending-created')h.ctx.pendingOnboardingCreated={model:h.ctx.model,sessionKey:h.ctx.session,ownerId:'viewer',kind:'property',entity:created};
  if(source==='landing')h.ctx.landingSessionSnapshot={owner:h.ctx.model,session:h.ctx.session,state:{...initial,properties:[created]}};
  await h.api.activateProfile('property',created.id,options);
  assert.match(card(h,'new').innerHTML,/Frissen mentett házam/);assert.match(card(h,'new').innerHTML,/63 M Ft/);assert.equal(h.calls.length,1);
 }
});

test('foreign supplied data and unsafe thumbnail schemes do not enter the owned-profile cards',async()=>{
 const h=harness();await h.api.activateProfile('search','foreign-profile',{profile:{...search('foreign-profile','Foreign confidential profile','another-user'),maxPrice:987654321}});
 assert.doesNotMatch(card(h,'new').innerHTML,/Foreign confidential profile|987654321/);
 const own={...property('unsafe-property','Saját kép nélküli ingatlan'),images:['javascript:alert(1)']};
 await h.api.activateProfile('property',own.id,{profile:own});assert.match(card(h,'new').innerHTML,/src="\/assets\/living.jpg"/);assert.doesNotMatch(card(h,'new').innerHTML,/javascript:/);
});

test('a sparse own picker summary updates supplied facts while retaining the actual photo and omitted facts',async()=>{
 const h=harness(),owned=h.ctx.state.properties[0];h.ctx.model.getState=()=>{throw new Error('Progress must not fetch another state');};
 await h.api.activateProfile('property',owned.id,{profile:{id:owned.id,ownerId:'viewer',title:'A profilválasztó friss címe',price:88.2,images:undefined,area:undefined,rooms:undefined}});
 const html=card(h,'new').innerHTML;
 assert.match(html,/A profilválasztó friss címe/);assert.match(html,/88,2 M Ft/);assert.doesNotMatch(html,/79,5 M Ft/);
 assert.match(html,/src="\/assets\/my-house.jpg"/);assert.match(html,/72 m²/);assert.match(html,/3 szoba/);assert.match(html,/Debrecen/);assert.equal(h.calls.length,1);
 const cleared=harness();cleared.ctx.model.getState=()=>{throw new Error('Progress must not fetch another state');};
 await cleared.api.activateProfile('property',owned.id,{profile:{id:owned.id,ownerId:'viewer',title:'',price:null,area:null,rooms:null,images:[]}});
 const clearedHtml=card(cleared,'new').innerHTML;
 assert.match(clearedHtml,/Saját ingatlan/);assert.match(clearedHtml,/src="\/assets\/living.jpg"/);assert.doesNotMatch(clearedHtml,/79,5 M Ft|72 m²|3 szoba/,'Explicit empty and null fields remain authoritative');
});

test('a partial authoritative active-profile reference keeps the full owned state photo and facts without reading again',()=>{
 const h=harness(),owned=h.ctx.state.properties[0];h.ctx.model.getState=()=>{throw new Error('Progress must not fetch another state');};
 h.api.observeActiveProfile({user:{id:'viewer'},active:{kind:'property',id:owned.id,title:'A friss állapot címe',price:84}});
 const html=card(h,'new').innerHTML;
 assert.match(html,/A friss állapot címe/);assert.match(html,/84 M Ft/);assert.doesNotMatch(html,/79,5 M Ft/);
 assert.match(html,/src="\/assets\/my-house.jpg"/);assert.match(html,/72 m²/);assert.match(html,/3 szoba/);assert.equal(h.calls.length,0);
});

test('keyboard scrolling remains inside a tall progress dialog while underlying shortcuts stay blocked',async()=>{
 const h=harness();let underlyingKeys=0;h.document.addEventListener('keydown',()=>underlyingKeys++);
 await h.api.activateProfile('search','next');
 const panel=h.status.querySelector('.active-profile-progress-dialog');Object.assign(panel,{clientHeight:120,scrollHeight:500,scrollTop:0});
 for(const [key,expected] of [['ArrowDown',40],['PageDown',142],['End',380],['ArrowDown',380],['ArrowUp',340],['Home',0],['PageUp',0]]){
  const event=h.dispatch('keydown',{key,target:h.dialog});assert.equal(event.defaultPrevented,true,key);assert.equal(panel.scrollTop,expected,key);assert.equal(h.document.activeElement,h.dialog);assert.equal(h.status.hidden,false);
 }
 panel.clientHeight=20;h.dispatch('keydown',{key:'PageDown',target:h.dialog});assert.equal(panel.scrollTop,40,'Even a very short viewport has a usable page step');h.dispatch('keydown',{key:'PageUp',target:h.dialog});assert.equal(panel.scrollTop,0);
 assert.equal(underlyingKeys,0,'Scroll keys cannot trigger shortcuts or scroll the mounted editor');
});

test('body scrolling is locked only while progress is visible and restored on every completion or cancellation',async()=>{
 for(const prior of ['', 'auto', 'scroll'])for(const exit of ['success','failure','logout','session']){
  const h=harness(),write=deferred();if(prior)h.document.body.style.overflow=prior;h.ctx.model.activate=()=>write.promise;
  const pending=h.api.activateProfile('search','next');assert.equal(h.document.body.style.overflow,'hidden',`${exit}: lock`);
  if(exit==='success'){write.resolve();await pending;h.advance(2200);}
  else if(exit==='failure'){write.reject(new Error('Activation failed'));await assert.rejects(pending,/Activation failed/);}
  else{
   if(exit==='logout')h.api.clearActiveProfileProgress({resetObservation:true});
   else{h.ctx.session='replaced-session';h.api.syncActiveProfileProgressSession();}
   assert.equal(h.document.body.style.overflow,prior,`${exit}: immediate restore`);write.resolve();await pending;
  }
  assert.equal(h.status.hidden,true,`${exit}: hidden`);assert.equal(h.document.body.style.overflow,prior,`${exit}: restore ${prior||'empty inline value'}`);
 }
});

test('replacing a completed progress dialog retains the original body overflow without accumulating listeners',async()=>{
 const h=harness();h.document.body.style.overflow='scroll';const listenerCount=()=>[...h.document.listeners.values()].reduce((total,list)=>total+list.length,0),initialListeners=listenerCount();
 await h.api.activateProfile('search','next');h.advance(1000);await h.api.activateProfile('property','next-property');
 assert.equal(h.document.body.style.overflow,'hidden');assert.equal(h.timers.size,1,'The replacement owns the only dismissal timer');assert.equal(listenerCount(),initialListeners);
 h.advance(2200);assert.equal(h.status.hidden,true);assert.equal(h.document.body.style.overflow,'scroll');assert.equal(listenerCount(),initialListeners);
});

test('chat read scheduling resumes once after a current progress dismissal is truly hidden',async()=>{
 for(const exit of ['success','failure','logout','session']){
  const h=harness(),write=deferred(),resumes=[],field=h.document.createElement('input');h.app.appendChild(field);field.focus();h.document.body.style.overflow='scroll';
  h.ctx.scheduleChatRead=()=>resumes.push({hidden:h.status.hidden,current:h.api.current,overflow:h.document.body.style.overflow,focused:h.document.activeElement});
  h.ctx.model.activate=()=>write.promise;const pending=h.api.activateProfile('search','next');assert.equal(resumes.length,0);
  if(exit==='success'){write.resolve();await pending;assert.equal(resumes.length,0,'Acknowledgement still leaves the full-screen progress visible');h.advance(2199);assert.equal(resumes.length,0);h.advance(1);}
  else if(exit==='failure'){write.reject(new Error('Activation failed'));await assert.rejects(pending,/Activation failed/);}
  else{
   if(exit==='logout')h.api.clearActiveProfileProgress({resetObservation:true});
   else{h.ctx.session='replacement-session';h.api.syncActiveProfileProgressSession();}
   write.resolve();await pending;
  }
  const expected=['success','failure'].includes(exit)?1:0;assert.equal(resumes.length,expected,exit);
  if(expected)assert.deepEqual(resumes[0],{hidden:true,current:null,overflow:'scroll',focused:field});
  h.api.clearActiveProfileProgress();h.advance(10000);assert.equal(resumes.length,expected,'Clearing an already hidden dialog cannot schedule a second receipt');
 }
});

test('commercial profile switch cards retain ordinary facts and omit stale room data in both perspectives',async()=>{
 const initial=snapshot(),next=initial.properties[0];Object.assign(initial.searches[0],{type:'Üzlethelyiség',minRooms:999,maxRooms:999});Object.assign(next,{type:'Üzlethelyiség',rooms:999,wholeRooms:999,halfRooms:999});
 const h=harness(initial);await h.api.activateProfile('property',next.id);
 for(const side of ['old','new']){const html=card(h,side).innerHTML;assert.match(html,/Üzlethelyiség/);assert.match(html,/Debrecen/);assert.doesNotMatch(html,/szoba|999/);}
 assert.match(card(h,'new').innerHTML,/72/);assert.match(card(h,'new').innerHTML,/<img\b[^>]*src="\/assets\/my-house.jpg"/);assert.equal(complete(h),true);
});
