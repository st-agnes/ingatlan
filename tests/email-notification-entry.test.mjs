import assert from 'node:assert/strict';
import test from 'node:test';
import {EMAIL_NOTIFICATION_ENTRY_KEY,EMAIL_NOTIFICATION_ENTRY_LIFETIME,parseEmailNotificationRoute,emailNotificationIntent,createEmailNotificationIntent,loadEmailNotificationIntent,saveEmailNotificationIntent,clearEmailNotificationIntent} from '../dist/email-notification-entry.js';
const id='12345678-9abc-4def-8123-456789abcdef';
const storage=()=>{const map=new Map();return {map,getItem:key=>map.get(key)||null,setItem:(key,value)=>map.set(key,value),removeItem:key=>map.delete(key)};};
test('notification routes accept exactly one typed ID and reject duplicate, ambiguous or executable query data',()=>{
 assert.deepEqual(parseEmailNotificationRoute('#notifications?notification='+id.toUpperCase()),{notificationId:id});
 for(const hash of ['#landing','#notifications','#login?notification='+id])assert.equal(parseEmailNotificationRoute(hash),null);
 for(const query of ['', 'notification=', 'notification=00000000-0000-0000-0000-000000000000', 'notification=javascript:alert(1)',
  'notification='+id+'&notification='+id, 'notification='+id+'&profile=other', 'notification='+id+'#fragment',
  'notification=%31'+id.slice(1), 'Notification='+id, 'notification='+id.replaceAll('-','')])
  assert.deepEqual(parseEmailNotificationRoute('#notifications?'+query),{invalid:true},query);
});
test('a tab-local notification intent contains only version, ID, nonce and time and expires fail-closed',()=>{
 const now=Date.now(),intent=createEmailNotificationIntent(id,now),tab=storage();assert.ok(intent);
 saveEmailNotificationIntent(intent,tab);assert.deepEqual(loadEmailNotificationIntent(tab,now),intent);
 assert.deepEqual(Object.keys(JSON.parse(tab.map.get(EMAIL_NOTIFICATION_ENTRY_KEY))).sort(),['createdAt','nonce','notificationId','version']);
 assert.equal(loadEmailNotificationIntent(storage(),now),null,'A new tab has no inherited in-memory return state.');
 assert.equal(loadEmailNotificationIntent(tab,now+EMAIL_NOTIFICATION_ENTRY_LIFETIME+1),null);
 for(const patch of [{version:2},{notificationId:'other-owner'},{nonce:'x'},{createdAt:now+60001},{createdAt:now-EMAIL_NOTIFICATION_ENTRY_LIFETIME-1},
  {createdAt:'now'},{email:'someone@lakaspiac.com'},{token:'secret'},{draft:{kind:'property'}}])assert.equal(emailNotificationIntent({...intent,...patch},now),null);
 assert.equal(clearEmailNotificationIntent('different-nonce',tab),false);assert.ok(loadEmailNotificationIntent(tab,now));
 assert.equal(clearEmailNotificationIntent(intent.nonce,tab),true);assert.equal(loadEmailNotificationIntent(tab,now),null);
});
test('email decision and conversation hints remain typed, optional and mutually exclusive through authentication',()=>{
 for(const options of [{action:'accept'},{action:'reject'},{view:'messages'}]){
  const [key,value]=Object.entries(options)[0],parsed=parseEmailNotificationRoute('#notifications?notification='+id+'&'+key+'='+value);assert.deepEqual(parsed,{notificationId:id,...options});
  const tab=storage(),intent=createEmailNotificationIntent(id,Date.now(),options);saveEmailNotificationIntent(intent,tab);assert.deepEqual(loadEmailNotificationIntent(tab),intent);
 }
 for(const suffix of ['&action=delete','&action=accept&action=reject','&action=accept&view=messages','&view=messages&view=messages','&view=other','&Action=accept','&action=%61ccept'])assert.deepEqual(parseEmailNotificationRoute('#notifications?notification='+id+suffix),{invalid:true});
 const intent=createEmailNotificationIntent(id);for(const options of [{action:'delete'},{view:'other'},{action:'accept',view:'messages'}])assert.equal(emailNotificationIntent({...intent,...options}),null);
});
test('malformed or denied tab storage cannot create a usable authentication handoff',()=>{
 const tab=storage();for(const raw of ['{','null','[]','"text"','x'.repeat(501)]){tab.map.set(EMAIL_NOTIFICATION_ENTRY_KEY,raw);assert.equal(loadEmailNotificationIntent(tab),null);}
 const denied={getItem(){throw new Error('denied');},setItem(){throw new Error('denied');},removeItem(){throw new Error('denied');}};
 assert.equal(loadEmailNotificationIntent(denied),null);assert.equal(clearEmailNotificationIntent(null,denied),false);
 assert.throws(()=>saveEmailNotificationIntent(createEmailNotificationIntent(id),denied),/helyi tárolását/);
 assert.throws(()=>saveEmailNotificationIntent({notificationId:id},tab),/nem nyitható/);
});
