/** A typed authentication return address, never a draft or an auth token. */
export const EMAIL_NOTIFICATION_ENTRY_KEY='otthonra.email-notification-entry.v1';
export const EMAIL_NOTIFICATION_ENTRY_LIFETIME=30*60*1000;
const guid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const noncePattern=/^[a-z0-9-]{12,100}$/i;
export function parseEmailNotificationRoute(hash){
 if(typeof hash!=='string'||!/^#notifications\?/.test(hash))return null;
 if(hash.length>200)return {invalid:true};
 const match=hash.match(/^#notifications\?notification=([a-fA-F0-9-]+)(?:&(action)=(accept|reject)|&(view)=(messages))?$/);
 return match&&guid.test(match[1])&& !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(match[1])
  ?{notificationId:match[1].toLowerCase(),...(match[2]?{action:match[3]}:{}),...(match[4]?{view:match[5]}:{})}:{invalid:true};
}
export function emailNotificationIntent(value,now=Date.now()){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['version','notificationId','nonce','createdAt','action','view'].includes(key))
  ||value.version!==1||typeof value.notificationId!=='string'||!guid.test(value.notificationId)
  ||/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value.notificationId)||typeof value.nonce!=='string'||!noncePattern.test(value.nonce)
  ||value.action!==undefined&&!['accept','reject'].includes(value.action)||value.view!==undefined&&value.view!=='messages'||value.action&&value.view
  ||!Number.isSafeInteger(value.createdAt)||value.createdAt>now+60000||now-value.createdAt>EMAIL_NOTIFICATION_ENTRY_LIFETIME)return null;
 return {version:1,notificationId:value.notificationId.toLowerCase(),nonce:value.nonce,createdAt:value.createdAt,...(value.action?{action:value.action}:{}),...(value.view?{view:value.view}:{})};
}
export function createEmailNotificationIntent(notificationId,now=Date.now(),options={}){
 const nonce=globalThis.crypto?.randomUUID?.()||'notification-'+now.toString(36)+'-'+Math.random().toString(36).slice(2);
 return emailNotificationIntent({version:1,notificationId,nonce,createdAt:now,...options},now);
}
export function loadEmailNotificationIntent(storage=globalThis.sessionStorage,now=Date.now()){
 try{const raw=storage?.getItem(EMAIL_NOTIFICATION_ENTRY_KEY);return typeof raw==='string'&&raw.length<=500?emailNotificationIntent(JSON.parse(raw),now):null;}catch{return null;}
}
export function saveEmailNotificationIntent(value,storage=globalThis.sessionStorage){
 const intent=emailNotificationIntent(value);if(!intent||!storage?.setItem)throw new Error('Az értesítés most nem nyitható meg.');
 try{storage.setItem(EMAIL_NOTIFICATION_ENTRY_KEY,JSON.stringify(intent));}catch{throw new Error('Az értesítés folytatásához engedélyezd a böngésző helyi tárolását.');}
 return intent;
}
export function clearEmailNotificationIntent(nonce,storage=globalThis.sessionStorage){
 if(nonce&&loadEmailNotificationIntent(storage)?.nonce!==nonce)return false;
 try{storage?.removeItem(EMAIL_NOTIFICATION_ENTRY_KEY);return true;}catch{return false;}
}
