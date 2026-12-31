import assert from 'node:assert/strict';
import test from 'node:test';
import {activityCounts,summarizeProfileActivity,selectActivityBadge,profileActivityBadge,selectNotificationBadge,activityBadgeText,activityBadgeClasses} from '../dist/activity-presentation.js';

const active={kind:'search',id:'active'},other={kind:'property',id:'other'};
const fields={incoming:['unseenIncomingLikeCount','pendingIncomingLikeCount'],matches:['unseenMatchCount','totalMatchCount'],messages:['unreadMessageCount','conversationCount']};
for(const [category,[fresh,total]]of Object.entries(fields)){
 test(`${category}: active new, inactive new, active existing and inactive existing have distinct priority`,()=>{
  const rows=[{...active,[fresh]:2,[total]:5},{...other,[fresh]:8,[total]:12}];
  assert.deepEqual(selectActivityBadge(rows,active,category),{count:2,isNew:true,isInactive:false});
  rows[0][fresh]=0;assert.deepEqual(selectActivityBadge(rows,active,category),{count:8,isNew:true,isInactive:true});
  rows[1][fresh]=0;assert.deepEqual(selectActivityBadge(rows,active,category),{count:5,isNew:false,isInactive:false});
  rows[0][total]=0;assert.deepEqual(selectActivityBadge(rows,active,category),{count:12,isNew:false,isInactive:true});
  rows[1][total]=0;assert.equal(selectActivityBadge(rows,active,category).count,0);
 });
 test(`${category}: each profile has its own new or total badge in a picker`,()=>{
  assert.deepEqual(profileActivityBadge({...active,[fresh]:2,[total]:9},active,category),{count:2,isNew:true,isInactive:false});
  assert.deepEqual(profileActivityBadge({...other,[fresh]:0,[total]:9},active,category),{count:9,isNew:false,isInactive:true});
 });
}
test('message totals count conversations independently of the number of unread messages',()=>{
 assert.deepEqual(activityCounts({unreadMessageCount:12,conversationCount:2},'messages'),{fresh:12,total:2});
});
test('notification new-since-visit counts win over unread totals and use purple classes',()=>{
 const fresh=selectNotificationBadge({newNotificationCount:3,unreadNotificationCount:10});assert.deepEqual(fresh,{count:3,isNew:true,isInactive:false});assert.equal(activityBadgeText(fresh),'3 új');assert.match(activityBadgeClasses(fresh,{notification:true}),/is-notification is-new/);
 const total=selectNotificationBadge({newNotificationCount:0,unreadNotificationCount:8});assert.deepEqual(total,{count:8,isNew:false,isInactive:false});assert.equal(activityBadgeText(total),'8');assert.match(activityBadgeClasses(total,{notification:true}),/is-notification is-total/);
});
test('malformed counts cannot create negative, infinite or NaN badge text',()=>{
 assert.deepEqual(activityCounts({unreadMessageCount:Infinity,conversationCount:-3},'messages'),{fresh:0,total:0});
 assert.equal(activityBadgeText({count:0,isNew:true}),'');assert.equal(selectActivityBadge(null,active,'messages').count,0);
});
test('zero-new badges retain their active, inactive or notification palette with a separate outline class',()=>{
 for(const [scope,options]of [[{isInactive:false},{}],[{isInactive:true},{}],[{}, {notification:true}]]){
  assert.match(activityBadgeClasses({count:0,isNew:true,...scope},options),/is-new is-zero-new$/);
  assert.doesNotMatch(activityBadgeClasses({count:2,isNew:true,...scope},options),/is-zero-new/);
  assert.doesNotMatch(activityBadgeClasses({count:0,isNew:false,...scope},options),/is-zero-new/);
 }
});

for(const [category,[fresh,total]]of Object.entries(fields)){
 test(`${category}: overview sums every distinct other profile without changing activity units`,()=>{
  const third={kind:'search',id:'third',[fresh]:6,[total]:2},rows=[{...active,[fresh]:3,[total]:1},{...other,[fresh]:4,[total]:5},third,{...other,[fresh]:4,[total]:5},{kind:'property',id:'missing'}];
  assert.deepEqual(summarizeProfileActivity(rows,active,category),{own:{fresh:3,total:1},others:{fresh:10,total:7}});
  assert.deepEqual(summarizeProfileActivity(rows,null,category),{own:{fresh:0,total:0},others:{fresh:13,total:8}},'An absent active profile leaves an honest zero own summary');
  assert.deepEqual(summarizeProfileActivity([{...active},{...other}],active,category),{own:{fresh:0,total:0},others:{fresh:0,total:0}});
 });
}
