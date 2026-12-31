export const ACTIVITY_COUNT_FIELDS=Object.freeze({
 incoming:Object.freeze({fresh:'unseenIncomingLikeCount',total:'pendingIncomingLikeCount'}),
 matches:Object.freeze({fresh:'unseenMatchCount',total:'totalMatchCount'}),
 messages:Object.freeze({fresh:'unreadMessageCount',total:'conversationCount'})
});

export const activityCount=value=>Number.isFinite(Number(value))?Math.max(0,Math.floor(Number(value))):0;
export const sameActivityProfile=(left,right)=>!!left?.id&&left.kind===right?.kind&&left.id===right?.id;

export function activityCounts(row,category){
 const fields=ACTIVITY_COUNT_FIELDS[category];if(!fields)return {fresh:0,total:0};
 const fresh=activityCount(row?.[fields.fresh]??(category==='incoming'?row?.pendingIncomingLikeCount:0));
 return {fresh,total:activityCount(row?.[fields.total])};
}

/** Summaries count each live owned profile once, retaining independent fresh/total units. */
export function summarizeProfileActivity(rows,active,category){
 const summary={own:{fresh:0,total:0},others:{fresh:0,total:0}},seen=new Set();
 for(const row of Array.isArray(rows)?rows:[]){
  if(!row?.id||!['property','search'].includes(row.kind))continue;
  const key=JSON.stringify([row.kind,row.id]);if(seen.has(key))continue;seen.add(key);
  const counts=activityCounts(row,category),target=sameActivityProfile(row,active)?summary.own:summary.others;
  target.fresh+=counts.fresh;target.total+=counts.total;
 }
 return summary;
}

/** New active activity wins, then new elsewhere, then existing active/other items. */
export function selectActivityBadge(rows,active,category){
 let own={fresh:0,total:0},others={fresh:0,total:0};
 for(const row of Array.isArray(rows)?rows:[]){const count=activityCounts(row,category),target=sameActivityProfile(row,active)?own:others;target.fresh+=count.fresh;target.total+=count.total;}
 if(own.fresh)return {count:own.fresh,isNew:true,isInactive:false};
 if(others.fresh)return {count:others.fresh,isNew:true,isInactive:true};
 if(own.total)return {count:own.total,isNew:false,isInactive:false};
 return {count:others.total,isNew:false,isInactive:true};
}

export function profileActivityBadge(row,active,category){
 const count=activityCounts(row,category);
 return {count:count.fresh||count.total,isNew:count.fresh>0,isInactive:!sameActivityProfile(row,active)};
}

export function selectNotificationBadge(state){
 const fresh=activityCount(state?.newNotificationCount);
 return {count:fresh||activityCount(state?.unreadNotificationCount),isNew:fresh>0,isInactive:false};
}

export function activityBadgeText(badge){return badge?.count?`${new Intl.NumberFormat('hu-HU').format(badge.count)}${badge.isNew?' új':''}`:'';}
export function activityBadgeClasses(badge,{notification=false}={}){
 return `profile-activity-badge ${notification?'is-notification':badge?.isInactive?'is-inactive':'is-active'} ${badge?.isNew?'is-new':'is-total'}${badge?.isNew&&activityCount(badge.count)===0?' is-zero-new':''}`;
}
