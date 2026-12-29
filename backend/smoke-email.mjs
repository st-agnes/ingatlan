/** Disposable integration helper: completes the actual OTP challenge, never bypasses it. */
import assert from 'node:assert/strict';
const nativeFetch=globalThis.fetch.bind(globalThis);
let checkedPendingGate=false;
const upgradedTokens=new Map();
const captureKey=process.env.Tests__EmailCaptureKey||process.env.OTTHONRA_EMAIL_CAPTURE_KEY||'';
export async function verifyEmailSession(origin,session,{resend=false}={}){
 const endpoint=new URL(origin);assert.ok(endpoint.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname),'Disposable email capture is restricted to loopback HTTP');
 if(!session.verificationRequired)return session;
 assert.ok(captureKey.length>=32,'Real API smoke requires a per-run email capture key and the guarded capture transport');
 const base=new URL('/api/auth/',origin),headers={Authorization:`Bearer ${session.accessToken}`};
 if(!checkedPendingGate){
  for(const path of ['/api/me','/api/me/entities']){const denied=await nativeFetch(new URL(path,origin),{headers});assert.equal(denied.status,403,'Unverified JWT cannot access private account data');}
  checkedPendingGate=true;
 }
 if(resend){const response=await nativeFetch(new URL('resend-verification',base),{method:'POST',headers,signal:AbortSignal.timeout(15000)});assert.equal(response.status,202);}
 const response=await nativeFetch(new URL('test/email-code',base),{headers:{...headers,'X-Email-Capture-Key':captureKey},signal:AbortSignal.timeout(10000)});
 assert.equal(response.status,200,'Only the current pending account can inspect its disposable captured code');
 const {code}=await response.json();assert.match(code,/^\d{6}$/);
 const verified=await nativeFetch(new URL('verify-email',base),{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({code}),signal:AbortSignal.timeout(15000)});
 assert.equal(verified.status,200,'The real server must accept the captured single-use code');
 const full=await verified.json();assert.equal(full.verificationRequired,false);assert.equal(full.user.emailVerified,true);assert.ok(full.accessToken);return full;
}
if(captureKey){
 globalThis.fetch=async(input,options={})=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(/^\/api\/auth\/(register|login)$/.test(url.pathname))assert.ok(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname),'Never use capture credentials against an external service');
  const headers=new Headers(options.headers),original=headers.get('Authorization');
  if(original&&upgradedTokens.has(original))headers.set('Authorization',upgradedTokens.get(original));
  options={...options,headers};
  let response=await nativeFetch(input,options);
  // The destructive previous-schema CI fixture deliberately removes verification.
  // Real authorization must reject first; then explicitly complete a new challenge.
  if(response.status===403&&original?.startsWith('Bearer ')&&!url.pathname.startsWith('/api/auth/')){
   const status=await nativeFetch(new URL('/api/auth/verification-status',url.origin),{headers});
   if(status.ok&&(await status.json()).verificationRequired){
    const full=await verifyEmailSession(url.origin,{accessToken:headers.get('Authorization').slice(7),verificationRequired:true},{resend:true});
    headers.set('Authorization',`Bearer ${full.accessToken}`);upgradedTokens.set(original,headers.get('Authorization'));
    response=await nativeFetch(input,{...options,headers});
   }
  }
  if(response.ok&&options.method==='POST'&&/^\/api\/auth\/(register|login)$/.test(url.pathname)){
   const session=await response.clone().json();
   if(session.verificationRequired){const full=await verifyEmailSession(url.origin,session);return new Response(JSON.stringify(full),{status:response.status,headers:response.headers});}
  }
  return response;
 };
}

export async function checkEmailResetSecurity(origin,session){
 const api=new URL('/api/',origin),auth={Authorization:`Bearer ${session.accessToken}`},json={'Content-Type':'application/json'};
 const call=async(path,{method='GET',body,headers={},status=200}={})=>{
  const response=await nativeFetch(new URL(path,api),{method,headers:{...headers,...(body?json:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
  assert.equal(response.status,status,`${method} ${path}: expected${status}, got${response.status}`);return response.status===204?null:response.json();
 };
 const absent=await call('auth/forgot-password',{method:'POST',body:{email:'absent-'+crypto.randomUUID()+'@example.test'},status:202});
 const present=await call('auth/forgot-password',{method:'POST',body:{email:session.user.email},status:202});assert.deepEqual(present,absent,'Forgot-password must not disclose account existence');
 const {token}=await call('auth/test/email-code?purpose=reset',{headers:{...auth,'X-Email-Capture-Key':captureKey}});assert.match(token,/^[a-f0-9]{64}$/);
 await call('auth/reset-password',{method:'POST',body:{token:token.slice(0,-1)+(token.endsWith('0')?'1':'0'),password:'NewResetPassword2027!'},status:400});
 await call('auth/reset-password',{method:'POST',body:{token,password:'NewResetPassword2027!'}});
 await call('auth/reset-password',{method:'POST',body:{token,password:'AgainPassword2027!'},status:400});
 const revoked=await nativeFetch(new URL('me',api),{headers:auth});assert.equal(revoked.status,401,'Password reset revokes the already issued JWT');
 return call('auth/login',{method:'POST',body:{email:session.user.email,password:'NewResetPassword2027!'}});
}
