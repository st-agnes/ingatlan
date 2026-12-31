import test from 'node:test';
import assert from 'node:assert/strict';
import {parseEmailRoute,emailPreferences,normalizeEmailSettings,emailActionMarkup,emailVerificationMarkup,emailSettingsMarkup} from '../dist/email-account.js';
const token='a'.repeat(43),preferences={contactRequests:true,matches:true,messages:false,accountActivity:false};
test('public email actions accept one bounded opaque token without retaining email or arbitrary return URLs',()=>{
 for(const mode of ['reset-password','email-unsubscribe'])assert.deepEqual(parseEmailRoute(`#${mode}?token=${token}&email=hidden@example.test&return=https://outside.test`),{mode,token});
 assert.deepEqual(parseEmailRoute('#verify-email'),{mode:'verify-email',token:null});assert.deepEqual(parseEmailRoute('#verify-email?token='+token),{mode:'verify-email',token});
 assert.deepEqual(parseEmailRoute('#forgot-password'),{mode:'forgot-password',token:null});
 for(const query of ['token=x','token='+token+'&token='+token,'token=%3Cscript%3E','token='+token+'.x'])assert.equal(parseEmailRoute('#reset-password?'+query).token,null);
 for(const route of ['#landing','#login','#verify-email/other','#verify-email?token='+token+'#other','#verify-email?'+ 'x'.repeat(2050)])assert.equal(parseEmailRoute(route),null);
});
test('verification links require one opaque token and expose only an explicit POST confirmation',()=>{
 for(const query of ['token=x','token='+token+'&token='+token,'token='+token+'&email=private@example.test','token='+token+'&return=https://outside.test','token='+token+'.x'])assert.deepEqual(parseEmailRoute('#verify-email?'+query),{mode:'verify-email',token:null,invalid:true});
 const html=emailVerificationMarkup({pending:true,link:true,canConfirm:true,token});assert.match(html,/id="email-verification-link-form" method="post"/);assert.match(html,/type="submit">Email-cím megerősítése/);assert.doesNotMatch(html,new RegExp(token));assert.doesNotMatch(html,/<input|autofocus|class="modal-actions"|href=/);
 for(const state of [{link:true,canConfirm:false},{invalidLink:true}])assert.doesNotMatch(emailVerificationMarkup(state),/<form/);
});
test('notification preferences retain explicit false and reject incomplete or nonboolean server settings',()=>{
 assert.deepEqual(emailPreferences(preferences,{strict:true}),preferences);assert.deepEqual(emailPreferences({...preferences,discovery:false},{strict:true}),preferences,'Legacy discovery preference is ignored');assert.equal(emailPreferences({messages:false}).messages,false);
 const settings={email:'pelda@example.test',emailVerified:false,deliveryAvailable:true,preferences};assert.deepEqual(normalizeEmailSettings(settings),settings);
 for(const value of [null,{...settings,emailVerified:'true'},{...settings,deliveryAvailable:1},{...settings,preferences:{messages:false}},{...settings,email:'secret\naddress'}])assert.throws(()=>normalizeEmailSettings(value));
});
test('account pages require an explicit action and never echo a private link token or post passwords in a URL',()=>{
 for(const mode of ['reset-password','email-unsubscribe']){
  const markup=emailActionMarkup({mode,token,error:'<script>hiba</script>'});assert.match(markup,/id="email-action-form" method="post"/);assert.doesNotMatch(markup,new RegExp(token));assert.doesNotMatch(markup,/<script>/);assert.match(markup,/&lt;script&gt;/);
 }
 assert.match(emailActionMarkup({mode:'reset-password',token}),/autocomplete="new-password"/);assert.doesNotMatch(emailActionMarkup({mode:'reset-password',token:null}),/<form/);
 assert.doesNotMatch(emailActionMarkup({mode:'reset-password',token,status:'success'}),/<form/);assert.match(emailActionMarkup({mode:'forgot-password',status:'sent'}),/Ha ehhez az email-címhez tartozik fiók/);
});
test('settings preserve separate notification categories and show disabled delivery honestly',()=>{
 const markup=emailSettingsMarkup({settings:{email:'pelda@example.test',emailVerified:false,deliveryAvailable:false,preferences}});
 assert.match(markup,/<h3>Emailes értesítések<\/h3>/);assert.equal((markup.match(/data-email-preference=/g)||[]).length,4);assert.doesNotMatch(markup,/Új találatok|emailPreference-discovery/);for(const state of [{},{loading:true},{error:'Hiba'}])assert.match(emailSettingsMarkup(state),/<h3>Emailes értesítések<\/h3>/);
 assert.match(markup,/levélküldés.*nincs bekapcsolva/);assert.match(markup,/data-action="email-resend-verification" disabled/);assert.match(markup,/name="emailPreference-messages" data-email-preference="messages">/);assert.match(markup,/name="emailPreference-contactRequests" data-email-preference="contactRequests" checked/);
 assert.doesNotMatch(emailSettingsMarkup({settings:{emailVerified:true,deliveryAvailable:true,preferences}}),/data-action="email-resend-verification"/);
 assert.doesNotMatch(markup,/name="(?:matches|submit|reset|elements)"/,'Preference controls cannot shadow HTMLFormElement methods');
});

test('email verification is an explicit six-digit same-tab code form with gesture-only paste',()=>{
 const html=emailVerificationMarkup({pending:true,email:'<private>@example.test',deliveryAvailable:true});assert.match(html,/id="email-verification-form" method="post"/);assert.match(html,/inputmode="numeric" autocomplete="one-time-code"/);assert.match(html,/pattern="\[0-9\]\{6\}"/);assert.match(html,/data-action="email-code-paste"/);assert.doesNotMatch(html,/<script>|verify-email\?token|value="[0-9]{6}"/);assert.match(html,/&lt;private&gt;/);assert.doesNotMatch(emailVerificationMarkup({pending:false}),/<form/);
 const unavailable=emailActionMarkup({mode:'forgot-password',status:'unavailable'});assert.match(unavailable,/nincs bekapcsolva/);assert.doesNotMatch(unavailable,/<form|elküldjük/);
});

test('verification states leave navigation to the global brand link while retaining code actions',()=>{
 for(const state of [{pending:true,deliveryAvailable:true},{pending:true,deliveryAvailable:false},{verified:true},{}]){
  const html=emailVerificationMarkup({...state,email:'registered@example.test'});
  assert.doesNotMatch(html,/<a\b|class="modal-actions"|href="#(?:login|landing)"|Másik fiókkal|Kezdőoldal/);
  if(state.pending){
   assert.match(html,/id="email-verification-form" method="post"/);
   assert.match(html,/data-action="email-code-paste"/);
   assert.match(html,/type="submit">Email-cím megerősítése/);
   assert.match(html,state.deliveryAvailable?/data-action="email-code-resend">/:/data-action="email-code-resend" disabled>/);
  }else assert.doesNotMatch(html,/<form/);
 }
 for(const mode of ['forgot-password','reset-password','email-unsubscribe']){
  const html=emailActionMarkup({mode,token});
  assert.match(html,/href="#login"/);assert.match(html,/href="#landing"/);
 }
});
