import * as commercialAttributes from '../dist/commercial-attributes.js';
/** Offline integration smoke tests with a minimal simulated DOM. These do not replace browser QA. */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {streetDemoData} from '../dist/street-demo-data.js';
import {createModel,demoPublicListing} from '../dist/model.js';
import {searchLocations,getLocation,resolveLegacyLocations,locations,MAX_SEARCH_LOCATIONS,toggleMapLocation} from '../dist/locations.js';
import * as propertyAttributes from '../dist/attributes.js';
import * as landAttributes from '../dist/land-attributes.js';
import * as attributeCardArt from '../dist/attribute-card-art.js';
import * as accountHelpers from '../dist/accounts.js';
import * as feedbackHelpers from '../dist/feedback.js';
import * as onboardingHelpers from '../dist/onboarding.js';
import * as contactPolicy from '../dist/contact-policy.js';
import * as energyRatingHelpers from '../dist/energy-rating.js';
import * as publicListingHelpers from '../dist/public-listings.js';
import {landingCarouselMarkup,LandingCarouselBuffer} from '../dist/landing-carousel.js';
import * as activityPresentation from '../dist/activity-presentation.js';
import * as propertyPhotoGallery from '../dist/property-photo-gallery.js';
import * as propertyPhotoPolicy from '../dist/property-photo-policy.js';
import * as creditPricing from '../dist/credit-pricing.js';
import * as emailNotificationEntry from '../dist/email-notification-entry.js';
import * as listingEntryHelpers from '../dist/listing-entry.js';
import * as campaignHelpers from '../dist/campaign-pages.js';
import * as interestHelpers from '../dist/interest.js';
import * as matchingPresentationHelpers from '../dist/matching-presentation.js';
import * as userNameHelpers from '../dist/user-names.js';
import * as phoneNumberHelpers from '../dist/phone-number.js';
import * as emailAccountHelpers from '../dist/email-account.js';
import {ApiModel,fetchPublicListing as fetchApiPublicListing} from '../dist/api.js';
import {regions as canonicalRegions} from '../dist/regions-data.js';


// A bounded source-backed address fixture keeps unrelated UI checks independent of a nationwide scan.
const pinnedAddressIds=new Set(streetDemoData.map(street=>street.id)),addressScopes=new Set();
const addressTestStreets=JSON.parse(gunzipSync(await fs.readFile(new URL('../dist/data/streets.json.gz',import.meta.url)))).filter(item=>{
 if(!item.id)return false;const scope=[item.city,item.district,...item.postalCodes].join('|'),first=!addressScopes.has(scope);addressScopes.add(scope);
 return first||pinnedAddressIds.has(item.id)||['Nádor utca','Böszörményi út','Egyetem sugárút'].includes(item.streetName);
}).map(item=>({...item,kind:'street'}));
function testStreetName(context){const label=context?.document?.getElementById('property-location-edit')?.getAttribute('aria-label')?.replace(/: helyszín szerkesztése$/,'');const location=locations.find(item=>item.label===label)||getLocation(typeof context==='string'?context:'city:Debrecen');const postal=context?.document?.getElementById('f-postalCode')?.value;return addressTestStreets.find(item=>item.city===location.city&&(!location.district||item.district===location.district)&&(!postal||item.postalCodes.includes(postal)))?.streetName;}

const publicSourceKey=(kind,character='a')=>kind+'-'+character.repeat(64);
const landingRegions=[{id:'HU110',label:'Budapest'},{id:'HU321',label:'Hajdú-Bihar'},{id:'HU232',label:'Somogy'}];
function landingFixture(region){const selected=landingRegions.find(item=>item.id===region)||null;return {regions:landingRegions,region:selected,scope:selected?'region':'national',searches:region==='HU232'?[]:[{key:'s-public',sourceKey:publicSourceKey('search','b'),title:'Kertes otthont keresünk',ownerFirstName:'Anna',type:'Lakás',locations:[region==='HU321'?'Debrecen':'Budapest XIII. kerület'],minPrice:null,maxPrice:90,minArea:50,maxArea:null,minRooms:2,maxRooms:null,ownerAccountType:'private'}],properties:region==='HU232'?[]:[{key:'p-public',sourceKey:publicSourceKey('property','a'),title:'Napfényes erkélyes otthon',ownerFirstName:'Péter',type:'Lakás',location:region==='HU321'?'Debrecen':'Budapest',price:82,area:60,wholeRooms:2,halfRooms:1,rooms:2.5,lotArea:null,ownerAccountType:'agent'}]};}

const source=await fs.readFile(new URL('../dist/app.js',import.meta.url),'utf8');
const decodeHtmlValue=value=>String(value).replace(/&(?:amp|lt|gt|quot|apos|#(?:x[0-9a-f]+|\d+));/gi,encoded=>{
 const key=encoded.slice(1,-1).toLowerCase(),named={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
 if(!key.startsWith('#'))return named[key];const code=key[1]==='x'?parseInt(key.slice(2),16):Number(key.slice(1));return code>=0&&code<=0x10ffff?String.fromCodePoint(code):encoded;
});
class Element {
 constructor(id,doc,markup='') {
  this.id=id;this.doc=doc;this.markup=markup;this._innerHTML='';this.textContent='';
  this.tagName=(markup.match(/^<([a-z][\w-]*)/i)?.[1]||'div').toUpperCase();
  this.attributes=Object.fromEntries([...markup.split('>')[0].replace(/^<[a-z][\w-]*/i,'').matchAll(/([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].map(match=>[match[1],decodeHtmlValue(match[2]??match[3]??match[4]??'')]));
  this.dataset=new Proxy(Object.fromEntries(Object.entries(this.attributes).filter(([name])=>name.startsWith('data-')).map(([name,value])=>[name.slice(5).replace(/-([a-z])/g,(_match,letter)=>letter.toUpperCase()),value])),{set:(target,key,value)=>{target[key]=String(value);this.attributes['data-'+String(key).replace(/[A-Z]/g,letter=>'-'+letter.toLowerCase())]=String(value);return true;}});
  this.className=this.attributes.class||'';this.value=this.attributes.value||'';this.name=this.attributes.name||'';this.step=this.attributes.step||'';this.type=this.attributes.type||'';
  this.required=/\srequired(?:\s|>)/.test(markup);this.validity={badInput:false};
  for(const name of ['customError','valueMissing','typeMismatch','patternMismatch','tooShort','tooLong','rangeUnderflow','rangeOverflow','stepMismatch','valid'])Object.defineProperty(this.validity,name,{enumerable:true,get:()=>this.constraintFlags()[name]});
  if(markup.startsWith('<select')) {const option=[...markup.matchAll(/<option\b([^>]*)>([^<]*)/g)],selected=option.find(match=>/\bselected\b/.test(match[1]))||option[0];this.value=decodeHtmlValue(selected?.[1].match(/\bvalue="([^"]*)"/)?.[1]??selected?.[2]??'');}
  if(markup.startsWith('<textarea'))this.value=decodeHtmlValue(markup.match(/^[^>]*>([\s\S]*?)<\/textarea>/)?.[1]||'');
  this.checked=/\schecked(?:\s|>)/.test(markup);this.disabled=/\sdisabled(?:\s|>)/.test(markup);this.hidden=/\shidden(?:\s|>)/.test(markup);
  this.style={setProperty(name,value){this[name]=String(value);},removeProperty(name){delete this[name];}};this.handlers={};this.scrollHeight=500;this.scrollTop=0;this.validationMessage='';this.reportedValidity=0;
  this.classList={toggle:(name,on)=>{const classes=new Set(this.className.split(' ').filter(Boolean));if(on??!classes.has(name))classes.add(name);else classes.delete(name);this.className=[...classes].join(' ');},remove:(...names)=>names.forEach(name=>this.classList.toggle(name,false)),add:(...names)=>names.forEach(name=>this.classList.toggle(name,true)),contains:name=>this.className.split(' ').includes(name)};
 }
 set value(value){this._value=String(value??'');}
 get value(){return this._value;}
 set innerHTML(value){if(this.id==='app')for(const key of this.doc.elements.keys())if(key.startsWith('fixture-attribute-topic-'))this.doc.elements.delete(key);this.doc.retirePublicMatchSurfaces(this.id);const previous=this._innerHTML;this._innerHTML=value;this.innerHTMLWasAssigned=true;if(['app','modal-root'].includes(this.id)||this.bodyChild){for(const match of previous.matchAll(/\sid=["']([^"']+)["']/g))if(!['app','modal-root','toast'].includes(match[1]))this.doc.elements.delete(match[1]);}else this.doc.replaceContents(this.id,value);if(this.id==='modal-root'){const markup=value.match(/<[^>]*class="modal(?:\s[^"]*)?"[^>]*>/)?.[0];this.doc.currentModal=markup?new Element('__modal-'+(++this.doc.modalSerial),this.doc,markup):null;if(this.doc.currentModal)this.doc.currentModal.isModal=true;}}
 get innerHTML(){return this._innerHTML;}
 insertAdjacentHTML(position,value){assert.ok(['afterbegin','beforeend'].includes(position));for(const id of ['app','modal-root']){const root=this.doc.elements.get(id),html=root._innerHTML,opening=[...html.matchAll(/<([a-z][\w-]*)\b[^>]*>/gi)].find(match=>match[0].includes(` id="${this.id}"`));if(opening){let at=opening.index+opening[0].length;if(position==='beforeend'){const tag=opening[1];let depth=1;for(const token of html.slice(at).matchAll(new RegExp(`</?${tag}\\b[^>]*>`,'gi'))){depth+=token[0].startsWith('</')?-1:1;if(!depth){at+=token.index;break;}}}root._innerHTML=html.slice(0,at)+value+html.slice(at);return;}}}
 appendChild(element){
  const attributes={...element.attributes,id:element.id,...(element.className?{class:element.className}:{})},tag=element.tagName.toLowerCase(),markup='<'+tag+Object.entries(attributes).map(([name,value])=>' '+name+'="'+String(value).replaceAll('&','&amp;').replaceAll('"','&quot;')+'"').join('')+'>'+element.innerHTML+'</'+tag+'>';
  this.insertAdjacentHTML('beforeend',markup);this.doc.elements.set(element.id,element);return element;
 }
 remove(){this.doc.removeElement(this.id);}
 addEventListener(type,handler){const prior=this.handlers[type];this.handlers[type]=prior?event=>{prior(event);return handler(event);}:handler;}
 dispatchEvent(event){event.target??=this;if(!event.documentCaptureDispatched){event.documentCaptureDispatched=true;for(const listener of this.doc.listeners.get(event.type)||[])if(listener.capture)listener.handler(event);}event.currentTarget=this;this.handlers[event.type]?.(event);if(event.bubbles&&!event.propagationStopped)this.parentElement?.dispatchEvent?.(event);return !event.defaultPrevented;}
 querySelectorAll(selector){return this.doc.selectWithin(this,selector);}
 querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
 closest(selector){for(let node=this;node;node=node.parentElement)if(selector.split(',').some(value=>{value=value.trim();return value.startsWith('#')?node.id===value.slice(1):node.doc.querySelectorAll(value).includes(node);}))return node;return null;}
 setAttribute(name,value){this.attributes[name]=String(value);if(name==='hidden')this.hidden=true;}
 getAttribute(name){return this.attributes[name]??null;}
 removeAttribute(name){delete this.attributes[name];if(name==='hidden')this.hidden=false;}
 setCustomValidity(message){this.validationMessage=String(message);}
 get form(){return this.closest('form');}
 get elements(){return this.tagName==='FORM'?this.querySelectorAll('input,select,textarea,button'):undefined;}
 get min(){return this.getAttribute('min')??'';}
 get max(){return this.getAttribute('max')??'';}
 get minLength(){return Number(this.getAttribute('minlength')??-1);}
 get maxLength(){return Number(this.getAttribute('maxlength')??-1);}
 get willValidate(){return !this.disabled&&!['hidden','button','reset','submit','image'].includes(this.type)&&['INPUT','SELECT','TEXTAREA'].includes(this.tagName);}
 constraintFlags(){
  const value=String(this.value??''),flags={customError:!!this.validationMessage,valueMissing:false,typeMismatch:false,patternMismatch:false,tooShort:false,tooLong:false,rangeUnderflow:false,rangeOverflow:false,stepMismatch:false,badInput:this.validity.badInput};
  if(this.willValidate){
   if(this.type==='radio'){
    const peers=this.doc.querySelectorAll('input[type="radio"]').filter(peer=>peer.name===this.name&&peer.form===this.form);
    flags.valueMissing=peers.some(peer=>peer.required)&&!peers.some(peer=>peer.checked);
   }else flags.valueMissing=this.required&&(this.type==='checkbox'?!this.checked:!value);
   if(value){
    if(this.type==='email')flags.typeMismatch=!/^[^\s@]+@[^\s@]+$/.test(value);
    if(this.type==='url'){try{const url=new URL(value);flags.typeMismatch=!url.protocol;}catch{flags.typeMismatch=true;}}
    const pattern=this.getAttribute('pattern');if(pattern!==null)try{flags.patternMismatch=!new RegExp('^(?:'+pattern+')$','u').test(value);}catch{}
    flags.tooShort=this.minLength>=0&&value.length<this.minLength;flags.tooLong=this.maxLength>=0&&value.length>this.maxLength;
    if(this.type==='number'){
     const number=Number(value),min=this.getAttribute('min'),max=this.getAttribute('max');
     flags.badInput||=!Number.isFinite(number);flags.rangeUnderflow=min!==null&&number<Number(min);flags.rangeOverflow=max!==null&&number>Number(max);
     const step=this.step==='any'?NaN:this.step?Number(this.step):1,base=min===null?0:Number(min);
     flags.stepMismatch=Number.isFinite(number)&&Number.isFinite(step)&&step>0&&Math.abs((number-base)/step-Math.round((number-base)/step))>1e-7;
    }
   }
  }
  flags.valid=!Object.values(flags).some(Boolean);return flags;
 }
 checkValidity(){
  if(this.tagName==='FORM'){let valid=true;for(const element of this.elements)if(!element.checkValidity())valid=false;return valid;}
  if(!this.willValidate)return true;
  if(this.validity.valid)return true;
  const event={type:'invalid',bubbles:false,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;}};this.lastInvalidEvent=event;this.dispatchEvent(event);return false;
 }
 reportValidity(){this.reportedValidity++;const valid=this.checkValidity();if(!valid&&!this.lastInvalidEvent?.defaultPrevented&&this.offsetParent!==null&&this.doc.activeElement!==this)this.focus();return valid;}

 focus(){this.doc.activeElement=this;this.doc.focusEvents.push(this.id);}
 blur(){if(this.doc.activeElement===this)this.doc.activeElement=null;}
 get offsetParent(){if(this.type==='hidden')return null;for(let node=this;node;node=node.parentElement)if(node.hidden||node.classList?.contains('hidden')||node.style?.display==='none')return null;return this.doc.getElementById('modal-root');}
 scrollIntoView(){}
 get parentElement(){return this.doc.parentOf(this.id);}
 contains(node){if(this.isModal)return this.doc.currentModal===this&&this.doc.getElementById(node?.id)===node&&this.doc.getElementById('modal-backdrop')?.contains(node)===true;for(let current=node;current;current=current.parentElement){if(current===this)return true;}return false;}
}

class Document {
 createElement(tag){return new Element('',this,`<${tag}>`);}
 constructor(){this.body={style:{overflow:''},appendChild:element=>{this.elements.set(element.id,element);element.bodyChild=true;return element;}};this.visibilityState='visible';this.hidden=false;this.hasFocus=()=>!this.hidden;this.elements=new Map();this.handlers={};this.listeners=new Map();this.currentModal=null;this.modalSerial=0;this.focusEvents=[];this.publicMatchSurfaces=new Map();for(const id of ['app','modal-root','toast'])this.elements.set(id,new Element(id,this));}
 // The public detail now marks the concrete visible connection surface,
 // rather than the whole article. Keep these two no-id class nodes in the
 // bounded fixture, derived solely from the current rendered parent markup.
 retirePublicMatchSurfaces(parentId){
  if(['app','modal-root','public-listing'].includes(parentId))for(const [key,element]of this.incomingSurfaces||[]){this.elements.delete(element.id);this.incomingSurfaces.delete(key);}
  for(const [selector,element]of this.publicMatchSurfaces||[]){if(['app','public-listing'].includes(parentId)||element.surfaceParentId===parentId){this.publicMatchSurfaces.delete(selector);this.elements.delete(element.id);}}
 }
 publicMatchSurface(selector){
  const className=selector==='.public-listing-mutual-dock'?'public-listing-mutual-dock':selector==='#public-listing-connection-context .public-listing-other-connection'?'public-listing-other-connection':null;if(!className)return null;
  const parentId=className==='public-listing-mutual-dock'?'app':'public-listing-connection-context',parent=this.getElementById(parentId),source=this.html;
  let content=parentId==='app'?this.elements.get('app').innerHTML:'';
  if(parent&&parentId!=='app'){
   const opening=[...source.matchAll(/<([a-z][\w-]*)\b[^>]*>/gi)].find(match=>match[0].includes(` id="${parentId}"`));
   if(opening){const start=opening.index+opening[0].length,tag=opening[1];let depth=1,end=start;for(const token of source.slice(start).matchAll(new RegExp(`</?${tag}\\b[^>]*>`,'gi'))){depth+=token[0].startsWith('</')?-1:1;if(!depth){end=start+token.index;break;}}content=source.slice(start,end);}
  }
  const opening=parent&&[...content.matchAll(/<([a-z][\w-]*)\b[^>]*>/gi)].find(match=>(match[0].match(/\bclass="([^"]*)"/)?.[1]||'').split(/\s+/).includes(className));
  if(!opening){const old=this.publicMatchSurfaces.get(selector);if(old)this.elements.delete(old.id);this.publicMatchSurfaces.delete(selector);return null;}
  let element=this.publicMatchSurfaces.get(selector);
  if(!element){element=new Element('__rendered-'+className,this,opening[0]);element.surfaceParentId=parentId;this.publicMatchSurfaces.set(selector,element);this.elements.set(element.id,element);}
  return element;
 }
 get html(){
  const app=this.elements.get('app')?.innerHTML,modal=this.elements.get('modal-root')?.innerHTML,progress=this.elements.get('active-profile-progress')?.innerHTML||'',pointPage=this.elements.get('property-point-page')?.innerHTML||'';
  // Repeated selectors share immutable markup. Compare current root strings
  // so nested innerHTML and direct _innerHTML writes also invalidate the cache.
  if(this.cachedHtml===undefined||this.cachedAppHtml!==app||this.cachedModalHtml!==modal||this.cachedProgressHtml!==progress||this.cachedPointPageHtml!==pointPage){
   this.cachedAppHtml=app;this.cachedModalHtml=modal;this.cachedProgressHtml=progress;this.cachedPointPageHtml=pointPage;
   // Give anonymous attribute-topic wrappers stable fixture identities so the
   // ordinary selector/ancestor machinery can mirror their real DOM state.
   let anonymousAttributes=0;this.cachedHtml=[app,modal,progress?`<div id="active-profile-progress">${progress}</div>`:'',pointPage?`<main id="property-point-page">${pointPage}</main>`:''].join('').replace(/<([a-z][\w-]*)([^>]*)>/gi,(markup,tag,attributes)=>{const tracked=/\bdata-(?:residential|land|commercial|room)-fields\b/.test(attributes)||/\bclass="[^"]*\beditor-step-label\b[^"]*"/.test(attributes);return !tracked||/\sid=/.test(attributes)?markup:`<${tag} id="fixture-attribute-topic-${++anonymousAttributes}"${attributes}>`;});
  }
  return this.cachedHtml;
 }
 replaceContents(id,value){for(const rootId of ['app','modal-root']){const root=this.elements.get(rootId),html=root._innerHTML,opening=[...html.matchAll(/<([a-z][\w-]*)\b[^>]*>/gi)].find(match=>match[0].includes(` id="${id}"`)||match[0].includes(` id='${id}'`));if(!opening)continue;const start=opening.index+opening[0].length,tag=opening[1].toLowerCase();let depth=1,end=start;for(const token of html.slice(start).matchAll(new RegExp(`</?${tag}\\b[^>]*>`,'gi'))){depth+=token[0].startsWith('</')?-1:1;if(depth===0){end=start+token.index;break;}}const old=html.slice(start,end);for(const match of old.matchAll(/\sid=["']([^"']+)["']/g))this.elements.delete(match[1]);root._innerHTML=html.slice(0,start)+value+html.slice(end);return;}}
 removeElement(id){for(const rootId of ['app','modal-root']){const root=this.elements.get(rootId),html=root._innerHTML,opening=[...html.matchAll(/<([a-z][\w-]*)\b[^>]*>/gi)].find(match=>match[0].includes(` id="${id}"`)||match[0].includes(` id='${id}'`));if(!opening)continue;const start=opening.index+opening[0].length,tag=opening[1].toLowerCase();let depth=1,end=start;for(const token of html.slice(start).matchAll(new RegExp(`</?${tag}\\b[^>]*>`,'gi'))){depth+=token[0].startsWith('</')?-1:1;if(!depth){end=start+token.index+token[0].length;break;}}for(const match of html.slice(opening.index,end).matchAll(/\sid=["']([^"']+)["']/g))this.elements.delete(match[1]);root._innerHTML=html.slice(0,opening.index)+html.slice(end);return;}this.elements.delete(id);}
 indexedEntries(){const markup=this.html;if(this.indexedMarkup!==markup){this.indexedMarkup=markup;this.indexedElements=[...markup.matchAll(/<([a-z][\w-]*)\b[^>]*\sid="([^"]+)"[^>]*>/gi)];this.indexedOpenings=new Map(this.indexedElements.map(match=>[match[2],match[0]]));}return this.indexedElements;}
 getElementById(id){if(this.elements.has(id))return this.elements.get(id);this.indexedEntries();const markup=this.indexedOpenings.get(id);if(!markup)return null;const full=markup.startsWith('<select')||markup.startsWith('<textarea')?this.html.match(new RegExp(`<${markup.startsWith('<select')?'select':'textarea'}[^>]*\\sid=["']${id}["'][^>]*>[\\s\\S]*?</${markup.startsWith('<select')?'select':'textarea'}>`))?.[0]||markup:markup;const element=new Element(id,this,full);this.elements.set(id,element);return element;}
 contains(node){return node?.doc===this;}
 querySelectorAll(selector){return this.selectWithin(this,selector);}
 querySelector(selector){if(selector==='.public-listing-mutual-dock'||selector==='#public-listing-connection-context .public-listing-other-connection')return this.publicMatchSurface(selector);if(selector==='.modal')return this.currentModal;if(selector.startsWith('.modal '))return this.currentModal?.querySelectorAll(selector)[0]||null;if(selector.startsWith('#'))return this.getElementById(selector.slice(1).split(' ')[0]);return null;}
 selectWithin(root,selector){
  const selectors=selector.split(',').map(value=>value.trim().replace(/^\.modal\s+/,'')),markup=root.isModal?this.elements.get('modal-root').innerHTML:this.html,selected=[];
  for(const match of root.isModal?markup.matchAll(/<([a-z][\w-]*)\b[^>]*\sid="([^"]+)"[^>]*>/gi):this.indexedEntries()){
   const element=this.getElementById(match[2]);if(!element||root!==this&&root===element)continue;
   if(selectors.some(value=>{const tag=value.match(/^[a-z]+/)?.[0];if(tag&&tag!==match[1].toLowerCase())return false;if(value.includes(':not(.modal-close)')&&element.classList.contains('modal-close'))return false;const negative=[...value.matchAll(/:not\(([^)]+)\)/g)].map(match=>match[1]);const positive=value.replace(/:not\([^)]+\)/g,'');const leaf=positive.trim().split(/[ >]+/).at(-1),id=leaf.match(/^#([\w:-]+)/)?.[1];if(id&&element.id!==id)return false;for(const [,name]of leaf.matchAll(/\.([\w-]+)/g))if(!element.classList.contains(name))return false;const attributesMatch=fragment=>[...fragment.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([,name,expected])=>{const actual=element.getAttribute(name);return actual!==null&&(expected===undefined||actual===expected);});if(!attributesMatch(positive))return false;for(const fragment of negative){if(fragment.startsWith('.')&&element.classList.contains(fragment.slice(1)))return false;if(fragment.startsWith('[')&&attributesMatch(fragment))return false;}return true;}))if(root.isModal||root.contains(element))selected.push(element);
  }
  if(selectors.includes('[data-seen-match-id]')&&this.html.includes('id="public-listing"'))for(const selector of ['.public-listing-mutual-dock','#public-listing-connection-context .public-listing-other-connection']){const element=this.publicMatchSurface(selector);if(element?.getAttribute('data-seen-match-id')!==null&&element&&(root===this||root.contains(element))&&!selected.includes(element))selected.push(element);}
  if(selectors.includes('[data-incoming-decision-id]')){
   this.incomingSurfaces??=new Map();const content=root.isModal?this.elements.get('modal-root').innerHTML:root===this?this.html:this.elements.get('app').innerHTML;
   for(const match of content.matchAll(/<(?:article|div)\b[^>]*data-incoming-decision-id="([^"]+)"[^>]*>/g)){
    const key=(root.isModal?'modal:':'app:')+match[1];let element=this.incomingSurfaces.get(key);if(!element){element=new Element('__incoming-surface-'+key,this,match[0]);element.surfaceParentId=root.isModal?'modal-backdrop':'app';this.incomingSurfaces.set(key,element);this.elements.set(element.id,element);}if(root===this||root.contains(element))selected.push(element);
   }
  }
  return selected;
 }

 parentOf(id){
  const surface=this.elements.get(id);if(surface?.surfaceParentId)return this.getElementById(surface.surfaceParentId);
  // SVG-rich choice cards reuse the parsed structure until markup changes.
  // Always resolve the current node; values, focus and visibility stay live.
  const markup=this.html;
  if(this.parentMarkup!==markup){
   const stack=[],parents=new Map(),voidTags=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
   for(const token of markup.matchAll(/<\/?([a-z][\w-]*)\b[^>]*>/gi)){
    const tag=token[1].toLowerCase(),opening=token[0];
    if(opening.startsWith('</')){const index=stack.findLastIndex(item=>item.tag===tag);if(index>=0)stack.length=index;continue;}
    const currentId=opening.match(/\sid=["']([^"']+)["']/)?.[1];if(currentId)parents.set(currentId,stack.findLast(item=>item.id)?.id||null);
    if(!voidTags.has(tag)&&!opening.endsWith('/>'))stack.push({tag,id:currentId});
   }
   this.parentMarkup=markup;this.parentIds=parents;
  }
  const parent=this.parentIds.get(id);return parent?this.getElementById(parent):null;
 }

 addEventListener(type,handler,options){const capture=typeof options==='boolean'?options:!!options?.capture,list=this.listeners.get(type)||[];if(!list.some(item=>item.handler===handler&&item.capture===capture))list.push({handler,capture});this.listeners.set(type,list);this.handlers[type]=event=>{event.type??=type;event.stopImmediatePropagation??=()=>{event.immediatePropagationStopped=true;};event.stopPropagation??=()=>{event.propagationStopped=true;};const pending=[];for(const item of [...(this.listeners.get(type)||[])].sort((a,b)=>Number(b.capture)-Number(a.capture))){if(event.immediatePropagationStopped)break;const result=item.handler(event);if(result?.then)pending.push(result);}return pending.length?Promise.all(pending):undefined;};}
 removeEventListener(type,handler,options){const capture=typeof options==='boolean'?options:!!options?.capture;this.listeners.set(type,(this.listeners.get(type)||[]).filter(item=>item.handler!==handler||item.capture!==capture));}
 listenerCount(type){return(this.listeners.get(type)||[]).length;}
}
test('DOM fixture markup stays fresh across root, nested and direct mutations while live fields remain current',()=>{
 const anonymousTopics=new Document();anonymousTopics.getElementById('app').innerHTML='<form id="topic-form"><div data-residential-fields><input id="residential-field" name="rooms"></div><div data-land-fields><input id="land-field" name="landZone"></div></form>';const residential=anonymousTopics.getElementById('topic-form').querySelector('[data-residential-fields]');assert.ok(residential);assert.equal(residential.querySelector('input').id,'residential-field');assert.equal(anonymousTopics.getElementById('topic-form').querySelector('#land-field').id,'land-field');assert.equal(anonymousTopics.getElementById('topic-form').querySelector('#topic-form'),null,'Element queries select descendants rather than the scope itself');residential.hidden=true;assert.equal(anonymousTopics.getElementById('residential-field').offsetParent,null);anonymousTopics.getElementById('app').innerHTML='<form id="topic-form"><div data-residential-fields><input id="residential-field" name="rooms"></div></form>';assert.equal(anonymousTopics.getElementById('topic-form').querySelector('[data-residential-fields]').hidden,false,'Replacing a form retires anonymous topic state');
 const attributesOnly=new Document();attributesOnly.getElementById('app').innerHTML='<section id="container" data-id="profile"><button data-id="profile"><span id="nested">Profil</span></button></section>';assert.equal(attributesOnly.getElementById('profile'),null,'A data-id attribute cannot create a DOM identity or parent cycle');assert.equal(attributesOnly.getElementById('nested').parentElement.id,'container');
 const doc=new Document(),app=doc.getElementById('app'),modal=doc.getElementById('modal-root');
 assert.equal(doc.html,'');
 app.innerHTML='<section id="left"><input id="field" value="first"><span id="removed"></span></section>';
 modal.innerHTML='<div id="dialog"><span id="dialog-child"></span></div>';
 assert.equal(doc.html,app.innerHTML+modal.innerHTML);
 const originalField=doc.getElementById('field');assert.equal(originalField.parentElement.id,'left');
 // The same IDs and equal-length strings must still replace stale structure.
 app.innerHTML='<section id="rght"><input id="field" value="other"><span id="new-one"></span></section>';
 assert.equal(doc.html,app.innerHTML+modal.innerHTML);
 const currentField=doc.getElementById('field');assert.notEqual(currentField,originalField);
 assert.equal(currentField.parentElement.id,'rght');assert.equal(currentField.value,'other');
 assert.equal(doc.getElementById('removed'),null);assert.ok(doc.getElementById('new-one'));
 currentField.value='edited live';currentField.hidden=true;
 assert.equal(doc.getElementById('rght').querySelector('input'),currentField);
 assert.equal(doc.getElementById('field').value,'edited live');assert.equal(currentField.offsetParent,null);
 doc.getElementById('rght').innerHTML='<div id="nested"><input id="replacement" value="fresh"></div>';
 assert.equal(doc.html,app.innerHTML+modal.innerHTML);assert.equal(doc.getElementById('field'),null);
 assert.equal(doc.getElementById('replacement').parentElement.id,'nested');
 doc.getElementById('nested').insertAdjacentHTML('afterbegin','<span id="inserted"></span>');
 assert.match(doc.html,/<div id="nested"><span id="inserted"><\/span>/);
 assert.equal(doc.getElementById('inserted').parentElement.id,'nested');
 modal.innerHTML='';assert.equal(doc.html,app.innerHTML);
 assert.equal(doc.getElementById('dialog-child'),null);assert.equal(doc.getElementById('dialog'),null);
 assert.equal(doc.getElementById('replacement').value,'fresh');
 app.innerHTML='<main id="public-listing"><div id="public-listing-connection-context"><aside class="public-listing-other-connection">Másik saját keresés</aside></div></main>';
 const surface=doc.querySelector('#public-listing-connection-context .public-listing-other-connection');assert.ok(surface);assert.equal(surface.parentElement.id,'public-listing-connection-context');surface.dataset.seenMatchId='rendered-match';assert.deepEqual(doc.querySelectorAll('[data-seen-match-id]'),[surface]);
 doc.getElementById('public-listing-connection-context').innerHTML='';assert.equal(doc.querySelector('#public-listing-connection-context .public-listing-other-connection'),null);assert.deepEqual(doc.querySelectorAll('[data-seen-match-id]'),[]);app.innerHTML='';assert.equal(doc.querySelector('.public-listing-mutual-dock'),null);
});

async function setup(options={}){
 const storage={getItem:()=>options.initialRaw?JSON.stringify(options.initialRaw):null,setItem:()=>{}},demoModel=createModel(storage,undefined,{streetLoader:async()=>addressTestStreets,...(options.geographyLoader?{geographyLoader:options.geographyLoader}:{})}),document=new Document();
 // This minimal DOM fixture exercises the immediate legacy picker unless a
 // test explicitly opts into the async catalogue callbacks below.
 delete demoModel.findLocations;delete demoModel.findStreets;
 const apiModel=Object.assign({...demoModel},{mode:'api'},options.apiOverrides||{});
 let fixtureAccountSnapshot=null;const fixtureStateReader=apiModel.getState;apiModel.getState=(...args)=>{const response=fixtureStateReader.apply(apiModel,args);if(response?.then)return response.then(value=>{fixtureAccountSnapshot=value;return value;});fixtureAccountSnapshot=response;return response;};
 const fixtureSaveEntity=apiModel.saveEntity;apiModel.saveEntity=async(...args)=>{const saved=await fixtureSaveEntity(...args);return args[0]==='property'&&saved?{ownerId:fixtureAccountSnapshot?.user?.id||demoModel.userId,photoCapacity:10,photoSlots:[],pendingPhotoPurchaseIds:[],pendingPhotoSlotCount:0,...saved}:saved;};
 if(options.apiOverrides?.feed&&!options.apiOverrides?.recommendations)apiModel.recommendations=async request=>{const items=await apiModel.feed(request);return {items,stage:items.length?'exact':'empty'};};
 if(options.apiOverrides?.matches&&!options.apiOverrides?.matchesPage)apiModel.matchesPage=async({limit=50,cursor=null,signal}={})=>{const rows=await apiModel.matches({activeOnly:true,messageMode:'none',...(signal?{signal}:{})}),items=Array.isArray(rows)?rows:rows?.items||[],offset=cursor?Number(cursor.replace('fixture-match-offset-','')):0;return {active:fixtureAccountSnapshot?.active||demoModel.getState().active,items:items.slice(offset,offset+limit),total:items.length,offset,limit,hasMore:offset+limit<items.length,nextCursor:offset+limit<items.length?'fixture-match-offset-'+(offset+limit):null,snapshotAt:new Date().toISOString()};};

 let selected=options.hosted?(options.authenticated?apiModel:null):demoModel;
 const animationFrames=new Map();let animationFrameSerial=0;const photoGalleries=[],photoEditors=[],carouselMounts=[],landingBatchCalls=[];
 const timers=[],connected=[],disconnected=[],navigations=[],landingCalls=[],landingSignals=[],windowEvents={},windowListeners=new Map(),regionStorage=options.regionStorage instanceof Map?options.regionStorage:new Map(Object.entries(options.regionStorage||{})),maps=[],pointPickers=[];
 const tabStorage=options.sessionStorage instanceof Map?options.sessionStorage:new Map(Object.entries(options.sessionStorage||{}));
 const entrySessionStorage={getItem:key=>tabStorage.get(key)||null,setItem:(key,value)=>tabStorage.set(key,value),removeItem:key=>tabStorage.delete(key)};
 let currentHash=options.hash??(options.pathname&&options.pathname!=='/'?'':options.hosted&&!options.authenticated?'#login':'');
 let currentPath=options.pathname||'/',currentSearch=options.search||'';
 const historyEntries=[{hash:currentHash,pathname:currentPath,search:currentSearch,state:null}];let historyIndex=0;
 const routeParts=value=>{const target=new URL(String(value??''),'https://test.example'+currentPath+currentSearch+currentHash);return {hash:target.hash,pathname:target.pathname,search:target.search};};
 const assignRoute=parts=>{currentHash=parts.hash;currentPath=parts.pathname;currentSearch=parts.search;};
 const history={get state(){return historyEntries[historyIndex].state;},pushState(state,_title,url){Object.assign(historyEntries[historyIndex],{hash:currentHash,pathname:currentPath,search:currentSearch});const next=routeParts(url);assignRoute(next);historyEntries.splice(++historyIndex);historyEntries.push({...next,state});},replaceState(state,_title,url){const next=routeParts(url);assignRoute(next);historyEntries[historyIndex]={...next,state};},back(){if(historyIndex===0)return;assignRoute(historyEntries[--historyIndex]);Promise.resolve().then(()=>windowEvents.popstate?.({type:'popstate'}));}};
 const ctx=vm.createContext({
  ...(options.captureAnimationFrames?{requestAnimationFrame:callback=>{animationFrames.set(++animationFrameSerial,callback);return animationFrameSerial;},cancelAnimationFrame:id=>animationFrames.delete(id)}:{}),
  // Ordinary tests advance only the profile-dialog completion clock; timing
  // cases capture its full duration and explicitly fire the completion timer.
  document,console,Intl,Date:options.Date||Date,Promise,URL,URLSearchParams,AbortController,navigator:options.navigator??{locks:{request:async(_name,claim)=>await claim()}},Event:class{constructor(type,{bubbles=false}={}){this.type=type;this.bubbles=bubbles;this.defaultPrevented=false;}preventDefault(){this.defaultPrevented=true;}stopPropagation(){this.propagationStopped=true;}},IntersectionObserver:options.IntersectionObserver,ResizeObserver:options.ResizeObserver,visualViewport:options.visualViewport,innerWidth:options.innerWidth,innerHeight:options.innerHeight,setTimeout:(callback,delay)=>{if(options.captureTimers)timers.push({callback,delay});else if(delay===2200||delay===200)Promise.resolve().then(callback);return timers.length;},clearTimeout:()=>{},
  history,location:{get pathname(){return currentPath;},get hash(){return currentHash;},set hash(value){const next=value?(value.startsWith('#')?value:'#'+value):'';if(next===currentHash)return;currentHash=next;historyEntries.splice(++historyIndex);historyEntries.push({hash:currentHash,pathname:currentPath,search:currentSearch,state:null});if(options.dispatchHashChanges)Promise.resolve().then(()=>windowEvents.hashchange?.());},get search(){return currentSearch;},origin:'https://test.example'},window:{history,scrollTo:()=>{},matchMedia:()=>({matches:!!options.mobile}),dispatchEvent:event=>windowEvents[event.type]?.(event),addEventListener:(type,handler)=>{const listeners=windowListeners.get(type)||[];listeners.push(handler);windowListeners.set(type,listeners);windowEvents[type]=event=>{const pending=[...(windowListeners.get(type)||[])].map(callback=>callback(event)).filter(value=>value?.then);return pending.length?Promise.all(pending):undefined;};},removeEventListener:(type,handler)=>{windowListeners.set(type,(windowListeners.get(type)||[]).filter(listener=>listener!==handler));}},
  OTTHONRA_CONFIG:options.hosted?{mode:'api',environment:options.environment||'test'}:{mode:'demo',environment:'local'},
  canonicalRegions,searchLocations,getLocation,resolveLegacyLocations,MAX_SEARCH_LOCATIONS,toggleMapLocation,...propertyAttributes,...landAttributes,...commercialAttributes,...attributeCardArt,...accountHelpers,...feedbackHelpers,...contactPolicy,...energyRatingHelpers,...publicListingHelpers,...campaignHelpers,...interestHelpers,...matchingPresentationHelpers,...userNameHelpers,...phoneNumberHelpers,...emailAccountHelpers,...Object.fromEntries(Object.entries(onboardingHelpers).filter(([name])=>!['loadDraft','saveDraft','clearDraft'].includes(name))),
  ...propertyPhotoGallery,...propertyPhotoPolicy,...creditPricing,...emailNotificationEntry,
  loadEmailNotificationIntent:()=>emailNotificationEntry.loadEmailNotificationIntent(entrySessionStorage),saveEmailNotificationIntent:value=>emailNotificationEntry.saveEmailNotificationIntent(value,entrySessionStorage),clearEmailNotificationIntent:nonce=>emailNotificationEntry.clearEmailNotificationIntent(nonce,entrySessionStorage),
  // File/IndexedDB behavior belongs to property-photo-browser. This fixture
  // retains legacy image serialization without pretending to implement files.
  openPropertyPhotoGallery:options=>{const call={...options,closed:false};photoGalleries.push(call);return()=>{if(call.closed)return;call.closed=true;options.onClose?.();};},
  attachPropertyPhotoEditor:async(_container,options)=>{photoEditors.push({container:_container,options});let currentCapacity=options.basePhotoCapacity??options.photoCapacity??10;const images=()=>{const field=document.getElementById('property-images');return field?String(field.value||'').split('\n').map(value=>value.trim()).filter(Boolean):[...(options.images||[])];},plan=()=>({count:images().length,currentCapacity,photoCapacity:Math.max(currentCapacity,images().length),cost:Math.max(0,images().length-currentCapacity)}),serialize=()=>({images:images(),photoCapacity:plan().photoCapacity,photoPurchaseCredits:plan().cost});return{getImages:images,getStoredImages:images,getPhotoCapacity:()=>plan().photoCapacity,getPlan:plan,serialize,flush:async()=>{},validateForSave:async()=>plan(),prepareForSave:async()=>serialize(),setOwnerKey:async()=>{},setActivePhotoRights:async property=>{currentCapacity=property.photoCapacity;},commit:async()=>{},cleanup(){},dispose(){}};},
  createPhotoUploadProgress:options.createPhotoUploadProgress||(()=>({clear(){},update(){},saving(){}})),
  prepareStoredPropertyPhotoTerms:options.prepareStoredPropertyPhotoTerms||(async(_scope,options)=>({photoCapacity:options.photoCapacity??10,photoPurchaseCredits:Math.max(0,(options.photoCapacity??10)-10)})),
  inspectPropertyPhotoDraft:options.inspectPropertyPhotoDraft||(async()=>null),
  prepareStoredPropertyPhotos:options.prepareStoredPropertyPhotos||(async(_scope,options)=>({images:[...(options.images||[])],photoCapacity:options.photoCapacity??10})),commitStoredPropertyPhotos:async()=>{},
  loadDraft:()=>onboardingHelpers.loadDraft(ctx.localStorage),saveDraft:draft=>onboardingHelpers.saveDraft(draft,ctx.localStorage),clearDraft:id=>onboardingHelpers.clearDraft(id,ctx.localStorage),
  ...listingEntryHelpers,...activityPresentation,loadListingEntryIntent:()=>listingEntryHelpers.loadListingEntryIntent(entrySessionStorage),saveListingEntryIntent:intent=>listingEntryHelpers.saveListingEntryIntent(intent,entrySessionStorage),clearListingEntryIntent:id=>listingEntryHelpers.clearListingEntryIntent(id,entrySessionStorage),pauseEntryDraftAuth:paused=>listingEntryHelpers.pauseEntryDraftAuth(paused,entrySessionStorage),entryDraftAuthPaused:()=>listingEntryHelpers.entryDraftAuthPaused(entrySessionStorage),sessionStorage:entrySessionStorage,
  findPublicLocations:options.findPublicLocations||(async(query,limit,options)=>searchLocations(query,limit,options)),findPublicStreets:options.findPublicStreets||(async()=>[]),validatePublicPropertyAddress:options.validatePublicPropertyAddress||((input,options)=>demoModel.validatePropertyAddress(input,options)),API_CONFIG_KEY:'otthonra.api',AUTH_ATTEMPT_KEY:'otthonra.auth.attempt',
  hostedMode:()=>!!options.hosted,deploymentEnvironment:()=>options.hosted?(options.environment||'test'):'local',
  getModel:()=>selected,
  requestAccountEmailAction:options.requestAccountEmailAction||(async()=>({deliveryAvailable:false})),
  __createLocationMap:(container,{selectedIds,onSelect})=>{const map={id:container.id,ids:[...selectedIds],disposed:false,select:onSelect,setSelection(ids){this.ids=[...ids];},destroy(){this.disposed=true;}};maps.push(map);return map;},
  __mountPropertyPointPicker:(container,config)=>{const picker={container,config,disposed:false,select(point){if(!this.disposed)config.onChange(point);},fail(message){if(!this.disposed)config.onError(message);},dispose(){this.disposed=true;}};pointPickers.push(picker);return picker;},
  fetchPublicListing:options.fetchPublicListing||(async(kind,key)=>{try{return demoPublicListing(kind,key);}catch{const error=new Error('A hirdetés nem található.');error.status=404;throw error;}}),
  getListingContext:options.getListingContext||(async(kind,key,input)=>selected?.getListingContext?.(kind,key,input)??null),
  getListingProfiles:options.getListingProfiles||(async(kind,key,input)=>selected?.getListingProfiles?.(kind,key,input)??{kind:kind==='property'?'search':'property',items:[],total:0,offset:0,limit:50,hasMore:false}),
  getListingEntry:options.getListingEntry||(async(kind,key,input)=>selected?.getListingEntry?.(kind,key,input)??{kind:kind==='property'?'search':'property',active:null,alternatives:[],total:0,connection:null,unavailableReason:null}),
  getListingMap:options.getListingMap||(async()=>null),
  landingCarouselMarkup,
  mountLandingCarousel:(host,config)=>{
   host.innerHTML=landingCarouselMarkup(config.kind,config.items,config.renderItem);
   const buffer=new LandingCarouselBuffer(config.items);let destroyed=false;
   const controller={host,config,buffer,get destroyed(){return destroyed;},destroy(){destroyed=true;},findItem:key=>buffer.find(key),advance(direction=1){if(destroyed||!config.isCurrent()||document.visibilityState==='hidden')return false;if(!buffer.move(direction))return false;host.innerHTML=landingCarouselMarkup(config.kind,buffer.items.slice(buffer.index).concat(buffer.items.slice(0,buffer.index)),config.renderItem);config.onBufferChange?.(buffer.items);return true;},getState:()=>({items:buffer.items,current:buffer.current,index:buffer.index})};
   carouselMounts.push(controller);return controller;
  },
  fetchLandingBatch:async(input={})=>{landingBatchCalls.push(input);return options.fetchLandingBatch?options.fetchLandingBatch(input):{kind:input.kind,items:[],hasMore:false,nextCursor:null};},
  fetchLanding:async(input={})=>{const {signal,...parameters}=input;landingCalls.push(parameters);landingSignals.push(signal);if(options.fetchLanding)return options.fetchLanding(input);return landingFixture(input.region);},
  detectLandingRegion:options.detectLandingRegion||(async()=>null),
  localStorage:{getItem:key=>regionStorage.get(key)||null,setItem:(key,value)=>regionStorage.set(key,value),removeItem:key=>regionStorage.delete(key)},
  disconnectApi:()=>{disconnected.push(true);selected=options.hosted?null:demoModel;return selected;},
  connectApi:async(...args)=>{connected.push(args);if(options.connectApi)await options.connectApi(...args);selected=apiModel;return apiModel;},
  FormData:class {constructor(form){this.values=form.values===undefined?mountedFormValues(document,form):Array.isArray(form.values)?form.values:Object.entries(form.values||{});}get(k){return this.values.find(([key])=>key===k)?.[1]}getAll(k){return this.values.filter(([key])=>key===k).map(([_key,value])=>value)}has(k){return this.values.some(([key])=>key===k)}[Symbol.iterator](){return this.values[Symbol.iterator]()}}
 });
 const body=source.replace(/^import[^\n]+\n/gm,'').replaceAll("import('./location-map.js')",options.mockMaps?'Promise.resolve({createLocationMap: __createLocationMap,mountPropertyPointPicker:__mountPropertyPointPicker})':"import('./location-map.js')");
 if(!options.apiOverrides?.attachPropertyPhotos)apiModel.attachPropertyPhotos=async(id,{images})=>{const pending=onboardingHelpers.loadDraft(ctx.localStorage),base=pending?.completedData||fixtureAccountSnapshot?.properties?.find(item=>item.id===id)||{};return apiModel.saveEntity('property',{...base,images,photoCapacity:pending?.activePhotoCapacity??base.photoCapacity??10,photoPurchaseCredits:0},id);};
 ctx.window.location=ctx.location;ctx.location.assign=url=>{navigations.push(url);};
 options.onDocument?.(document,windowEvents);
 await vm.runInContext(`(async()=>{${body}\nglobalThis.ui={nativeFormValidationMessage,clearNativeFormValidation,checkInformalValidity,reportInformalValidity,requestTimestamp,incomingRequestTimes,captureDecisionScope,loadMoreIncoming,loadMoreMatches,markRenderedIncomingSeen,getIncomingSeenReceipts:()=>[...incomingSeenReceipts],profileCounterVersion,mergeProfileActivityRead,acceptSentMessage,applyIncomingSeenReceipt,applyFinancialReceipt,applyMatchSeenReceipt,applyNotificationReceipt,applyDecisionReceipt,consumeDiscoveryPair,repaintCachedDiscovery,refillRecommendations,markDiscoveryStale,getRecommendations:()=>feed,getRecommendationPage:()=>recommendationPage,getMatches:()=>matches,render,changePage,openConversation,openMessagesList,parseMessagesRoute,startOnboarding,openEditor,openDetails,openModal,closeModal,openActivation,openMessageProfiles,matchingTags,openFeedbackPackages,openFeedbackPurchase,openFeedbackPrompt,propertyInsightsPage,getFeedbackPrompt:()=>feedbackPrompt,getModelState:()=>state,getPublicListingContext:()=>publicListingView?.context};})()`,ctx);
 const click=async(dataset)=>{const target={dataset,closest:()=>target};await document.handlers.click({target,preventDefault(){}})};
 return{model:options.hosted?apiModel:demoModel,document,ctx,click,ui:ctx.ui,connected,disconnected,navigations,getSelectedModel:()=>selected,landingCalls,landingSignals,regionStorage,windowEvents,windowListenerCount:type=>(windowListeners.get(type)||[]).length,timers,maps,pointPickers,photoGalleries,photoEditors,carouselMounts,landingBatchCalls,runAnimationFrame:()=>{const pending=[...animationFrames.values()];animationFrames.clear();for(const callback of pending)callback();},runNextTimer:()=>timers.shift()?.callback(),runTimers:()=>{for(const timer of timers.splice(0))timer.callback();}};
}
const settle=async()=>{for(let i=0;i<32;i++)await Promise.resolve();};
function assertDockCost(markup,cost){
 if(cost)assert.match(markup,new RegExp('class="decision-credit-cost"[^>]*aria-label="'+cost+' kredit"'),'A paid interest shows its actual cost inside the inline coin');
 else assert.doesNotMatch(markup,/class="decision-credit-cost"/,'Free interest does not display a paid coin');
 assert.doesNotMatch(markup,/<small>\s*\d+ kredit<\/small>/,'The coin replaces the separate credit-caption line');
}


const activeMap=(t,id)=>{const map=t.maps.findLast(item=>item.id===id&&!item.disposed);assert.ok(map,`Missing active map ${id}`);return map;};
const debrecenQuarter=name=>{const location=searchLocations(name,12).find(item=>item.kind==='neighborhood'&&item.city==='Debrecen'&&item.name===name);assert.ok(location,`Missing canonical ${name}`);return location;};

async function chooseLocation(t,id){const input=t.document.getElementById('location-input');input.value=getLocation(id).label;input.handlers.input();await settle();if(t.timers.length){const lookup=t.timers.findLast(timer=>timer.delay===200);if(lookup)await lookup.callback();await settle();}const list=t.document.getElementById('location-options');assert.match(list.innerHTML,new RegExp(id.replaceAll('.','\\.')));const target={dataset:{locationId:id},closest:()=>target};list.handlers.click({target});}
function mountedFormValues(document,form){
 const values=[];
 for(const match of document.html.matchAll(/<(?:input|select|textarea)\b[^>]*\sid="([^"]+)"[^>]*>/g)){
  const input=document.getElementById(match[1]);
  if(!input?.name||!form.contains(input)||input.disabled)continue;
  let disabledByGroup=false;for(let parent=input.parentElement;parent&&parent!==form;parent=parent.parentElement)if(parent.disabled)disabledByGroup=true;
  if(disabledByGroup||['checkbox','radio'].includes(input.type)&&!input.checked)continue;
  values.push([input.name,input.type==='checkbox'?(input.value||'on'):input.value]);
 }
 return values;
}
function formInputEvent(t,input,type='change'){
 const event={type,target:input,currentTarget:input,bubbles:true,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.propagationStopped=true;}};
 input.dispatchEvent(event);return event;
}
function chooseOptionalCard(t,name,value){
 const input=t.document.getElementById('f-'+name);assert.ok(input,`Missing canonical ${name}`);
 const desired=value==null?'':String(name==='condition'?propertyAttributes.normalizeCondition(value):name==='building'?propertyAttributes.normalizeBuilding(value):value),buttons=t.document.getElementById('entity-form').querySelectorAll('button').filter(button=>button.dataset.attributeName===name);
 const cycle=t.document.getElementById('entity-form').querySelectorAll('button').find(button=>button.dataset.amenityCycle===name);
 if(cycle){for(let count=0;count<3&&input.value!==desired;count++)cycle.handlers.click({target:cycle,currentTarget:cycle,preventDefault(){}});assert.equal(input.value,desired);return;}
 if(!buttons.length){const radio=t.document.getElementById('entity-form').querySelectorAll('input').find(control=>control.type==='radio'&&control.name===name);if(radio){chooseRadio(t,name,desired);return;}input.value=desired;formInputEvent(t,input);return;}
 if(name==='floor'||name==='buildingFloors'){
  const choice=desired!==''&&Number(desired)>8?'other':desired;
  const button=buttons.find(button=>button.dataset.buildingNumberValue===choice);
  const selected=buttons.find(button=>button.getAttribute('aria-pressed')==='true');
  if(!desired){if(selected)selected.handlers.click({target:selected,currentTarget:selected,preventDefault(){}});return;}
  assert.ok(button,`Missing illustrated ${name} choice ${choice}`);
  if(button.getAttribute('aria-pressed')!=='true')button.handlers.click({target:button,currentTarget:button,preventDefault(){}});
  if(choice==='other'){const other=t.document.getElementById('f-'+name+'Other');other.value=desired;formInputEvent(t,other,'input');}
  return;
 }
 const selected=buttons.find(button=>button.getAttribute('aria-pressed')==='true');
 if(!desired){if(selected)selected.handlers.click({target:selected,currentTarget:selected,preventDefault(){}});return;}
 const button=buttons.find(button=>button.dataset.attributeValue===desired);assert.ok(button,`Missing illustrated ${name} value ${desired}`);
 if(button.getAttribute('aria-pressed')!=='true')button.handlers.click({target:button,currentTarget:button,preventDefault(){}});
}
function fillRequiredSellerAttributes(t,{condition='Jó',floor=0,buildingFloors=3}={}){
 chooseOptionalCard(t,'condition',condition);
 if(['Lakás','Üzlethelyiség'].includes(t.document.getElementById('f-type').value)){
  chooseOptionalCard(t,'floor',floor);chooseOptionalCard(t,'buildingFloors',buildingFloors);
 }
}
function chooseRadio(t,name,value){
 const controls=t.document.getElementById('entity-form').querySelectorAll('input').filter(input=>input.type==='radio'&&input.name===name),chosen=controls.find(input=>input.value===String(value??''));
 assert.ok(chosen,`Missing ${name} radio ${value}`);for(const input of controls)input.checked=input===chosen;formInputEvent(t,chosen);return chosen;
}
function chooseEnergy(t,name,value){const slider=t.document.getElementById('f-'+name+'-slider');assert.ok(slider);slider.value=String(energyRatingHelpers.energySliderIndex(value));formInputEvent(t,slider,'input');}
function chooseConstructionYear(t,value,exact=false){
 const year=value==null||value===''?null:Number(value),slider=t.document.getElementById('f-constructionYear-slider');assert.ok(slider,'The seller year is a real range control');slider.value=String(year==null?0:year===1950?5:year-1940);formInputEvent(t,slider,'input');
 const precision=t.document.getElementById('f-constructionYearExact');assert.ok(precision);if(year>1950&&precision.checked!==exact){precision.checked=exact;formInputEvent(t,precision);}
 assert.equal(t.document.getElementById('f-constructionYear').value,year==null?'':String(year));return slider;
}
function chooseLegacyConstructionAge(t,value){const result=propertyAttributes.normalizeConstructionYear({constructionAge:value});return chooseConstructionYear(t,result.constructionYear,false);}
function setEditorValues(t,values){
 const entries=Array.isArray(values)?values:Object.entries(values),type=t.document.getElementById('f-type'),desiredType=entries.find(([name])=>name==='type')?.[1];
 if(desiredType!==undefined){type.value=String(desiredType);type.handlers.change?.({target:type,currentTarget:type});}
 for(const [name,value] of entries){
  if(name==='constructionAge'){chooseLegacyConstructionAge(t,value);continue;}
  if(name==='constructionYear'){chooseConstructionYear(t,value,entries.find(([field])=>field==='constructionYearExact')?.[1]===true);continue;}
  const control=t.document.getElementById(name==='images'?'property-images':'f-'+name);
  if(!control||control.type==='checkbox')continue;
  if(control.type==='hidden'&&['floor','buildingFloors','condition','view','building','ceilingHeight','heatingType','insulated','airConditioning','solarPanels','privateGarden','balcony'].includes(name)&&!control.disabled){chooseOptionalCard(t,name,value);continue;}
  if(name==='energyRating'||name==='minEnergyRating'){chooseEnergy(t,name,value);continue;}
  control.value=String(value??'');
 }
 if(entries.some(([name])=>name==='title')){const title=t.document.getElementById('f-title');title?.handlers.input?.({target:title,currentTarget:title});}
 type?.handlers.change?.({target:type,currentTarget:type});
 for(const name of ['wholeRooms','halfRooms']){const control=t.document.getElementById('f-'+name);control?.handlers.input?.({target:control,currentTarget:control,inputType:'insertText'});}
}
function editorStep(t){return Array.from({length:6},(_value,index)=>t.document.getElementById('editor-step-'+index)).findIndex(step=>step&&!step.hidden);}
function editorAction(t,id){const button=t.document.getElementById(id);assert.ok(button,`Missing editor control ${id}`);assert.equal(button.disabled,false,`${id} must be enabled`);return button.handlers.click({target:button,currentTarget:button,preventDefault(){}});}
function propertyTypeCard(t,value){
 const cards=[...t.document.html.matchAll(/<button\b[^>]*\sid="([^"]+)"[^>]*\bdata-property-type="([^"]+)"[^>]*>/g)];
 const match=cards.find(match=>decodeHtmlValue(match[2])===value);assert.ok(match,`Missing illustrated property type ${value}`);return t.document.getElementById(match[1]);
}
function editorTypeStep(t){return Array.from({length:6},(_,index)=>index).find(index=>t.document.getElementById('editor-step-button-'+index)?.getAttribute('aria-label')==='Ingatlan típusa');}
function selectEditorType(t,value){
 const step=editorTypeStep(t);
 if(editorStep(t)!==step)editorAction(t,'editor-step-button-'+step);
 assert.equal(editorStep(t),step,'A property type can only be chosen on its own validated topic');
 const button=propertyTypeCard(t,value);button.handlers.click({target:button,currentTarget:button,preventDefault(){}});
 assert.equal(editorStep(t),step,'Selecting a property type must not navigate before an explicit Next action');
 return button;
}
function chooseEditorType(t,value){selectEditorType(t,value);return editorAction(t,'editor-next');}

function submitEditor(t,submitter){const form=t.document.getElementById('entity-form');return form.handlers.submit({preventDefault(){},currentTarget:form,submitter});}
async function submitEntity(t,values){
 const form=t.document.getElementById('entity-form');form.values=values;setEditorValues(t,values);
 if(!t.document.getElementById('editor-step-0'))return submitEditor(t);
 for(let attempts=0;attempts<6;attempts++){
  const before=editorStep(t),type=(Array.isArray(values)?values:Object.entries(values)).find(([name])=>name==='type')?.[1];
  const pending=before===editorTypeStep(t)&&type?chooseEditorType(t,type):submitEditor(t);await pending;
  if(!t.document.getElementById('entity-form'))return pending;
  if(before===5||editorStep(t)===before)return pending;
 }
}

function key(input,key){const event={key,preventDefault(){this.defaultPrevented=true;},stopPropagation(){}};input.handlers.keydown(event);return event;}
const searchValues=title=>({title,type:'Lakás',minPrice:'',maxPrice:'90',minArea:'40',maxArea:'',minRooms:'2',maxRooms:'',moveIn:'Rugalmas'});
async function createSearch(t,title='Új keresés'){t.ui.openEditor('search');await chooseLocation(t,'district:Budapest:13');await submitEntity(t,searchValues(title));await settle();return t.model.getState().searches.find(item=>item.title===title);}
test('native form errors use informal Hungarian and corrected values release only their own errors',async()=>{
 const t=await setup({hosted:true}),app=t.document.getElementById('app');
 app.innerHTML='<form id="native-form"><input id="native-email" type="email" required><input id="native-password" type="password" minlength="6" required><input id="native-count" type="number" min="2" max="10" step="2"><input id="native-pattern" pattern="[A-Z]{2}"><input id="native-web" type="url"><button id="native-submit" type="submit">Mentés</button></form>';
 const email=t.document.getElementById('native-email'),password=t.document.getElementById('native-password'),count=t.document.getElementById('native-count'),pattern=t.document.getElementById('native-pattern'),web=t.document.getElementById('native-web');
 assert.equal(t.ui.reportInformalValidity(email),false);assert.equal(email.validationMessage,'Add meg az e-mail-címedet.');assert.equal(email.lastInvalidEvent.defaultPrevented,false,'Ordinary controls retain the original native validation bubble');assert.equal(t.document.getElementById('native-email-validation-error'),null,'A native input never gets a second inline presenter');
 email.value='hibás-cím';formInputEvent(t,email,'input');assert.equal(email.validationMessage,'');assert.equal(t.ui.checkInformalValidity(email),false);assert.equal(email.validationMessage,'Adj meg egy érvényes e-mail-címet.');
 email.value='anna@example.hu';assert.equal(t.ui.checkInformalValidity(email),true,'Programmatic validation clears the owned stale error before reevaluating');assert.equal(email.validationMessage,'');
 password.value='rövid';formInputEvent(t,password,'input');assert.equal(t.ui.reportInformalValidity(password),false);assert.equal(password.validationMessage,'Legalább 6 karaktert adj meg.');password.value='hosszabb';formInputEvent(t,password,'input');assert.equal(password.checkValidity(),true);
 for(const [value,message]of [['1','Legalább 2 értéket adj meg.'],['12','Legfeljebb 10 értéket adj meg.'],['3','Adj meg egy megfelelő számértéket.']]){count.value=value;formInputEvent(t,count);assert.equal(t.ui.checkInformalValidity(count),false);assert.equal(count.validationMessage,message);}
 count.value='4';formInputEvent(t,count);assert.equal(count.checkValidity(),true);
 pattern.value='aa';assert.equal(t.ui.reportInformalValidity(pattern),false);assert.equal(pattern.validationMessage,'A kért formátumban add meg az értéket.');pattern.value='AA';formInputEvent(t,pattern);assert.equal(pattern.checkValidity(),true);
 web.value='nem webcím';assert.equal(t.ui.reportInformalValidity(web),false);assert.equal(web.validationMessage,'Adj meg egy érvényes webcímet.');web.value='https://example.hu';formInputEvent(t,web);assert.equal(web.checkValidity(),true);
 const business='Csak érvényes magyar mobilszámot adj meg.';email.setCustomValidity(business);formInputEvent(t,email,'input');assert.equal(t.ui.reportInformalValidity(email),false);assert.equal(email.validationMessage,business,'Native translation never clears independent business validation');
});
test('native radio correction clears the whole required group with or without a form',async context=>{
 for(const wrapped of [true,false])await context.test(wrapped?'form':'fieldset without form',async()=>{
  const t=await setup({hosted:true}),app=t.document.getElementById('app');app.innerHTML=(wrapped?'<form id="native-form">':'')+'<fieldset id="native-group"><input id="native-radio-a" type="radio" name="choice" value="a" required><input id="native-radio-b" type="radio" name="choice" value="b"><input id="native-other" type="radio" name="other" value="other" required></fieldset>'+(wrapped?'</form>':'');
  const first=t.document.getElementById('native-radio-a'),second=t.document.getElementById('native-radio-b'),other=t.document.getElementById('native-other');
  assert.equal(t.ui.reportInformalValidity(first),false);assert.equal(first.validationMessage,'Válassz egy lehetőséget.');assert.equal(t.ui.reportInformalValidity(other),false);
  second.checked=true;formInputEvent(t,second);assert.equal(first.validationMessage,'');assert.equal(first.checkValidity(),true,'Any checked peer satisfies a required radio group');assert.equal(second.checkValidity(),true);assert.equal(other.validationMessage,'Válassz egy lehetőséget.','Changing one group preserves another group’s error');
 });
});
test('native submit retries clear stale translated errors but preserve address and phone rules',async()=>{
 const t=await setup({hosted:true}),app=t.document.getElementById('app');app.innerHTML='<form id="native-form"><input id="native-email" type="email" required><input id="f-phone" type="tel" required><button id="native-submit" type="submit">Mentés</button></form>';
 const email=t.document.getElementById('native-email'),phone=t.document.getElementById('f-phone'),submit=t.document.getElementById('native-submit');
 assert.equal(t.ui.reportInformalValidity(email),false);email.value='anna@example.hu';phone.setCustomValidity('Adj meg egy érvényes magyar mobilszámot.');
 await t.document.handlers.click({target:submit,preventDefault(){}});assert.equal(email.validationMessage,'');assert.equal(email.checkValidity(),true);assert.equal(phone.validationMessage,'Adj meg egy érvényes magyar mobilszámot.');
 email.value='';assert.equal(t.ui.reportInformalValidity(email),false);email.value='peter@example.hu';await t.document.handlers.keydown({target:email,key:'Enter'});assert.equal(email.validationMessage,'');assert.equal(phone.validationMessage,'Adj meg egy érvényes magyar mobilszámot.');
});
test('initial app renders recommendation without private contacts',async()=>{const t=await setup(),html=t.document.getElementById('app').innerHTML;assert.match(html,/workspace-active-profile/);assert.match(html,/A következő fejezeted/);assert.match(html,/72,9/);assert.equal(html.includes('peter@example.hu'),false);assert.equal(html.includes('+36 30 555 0141'),false);});
test('every workspace page shares one framed active profile and its switcher keeps the current page',async()=>{
 const t=await setup(),initial=t.model.getState(),search=initial.searches.find(item=>item.id===initial.active.id);
 for(const destination of ['discover','incoming','properties','searches','matches','messages','credits','settings','notifications','insights']){
  await t.ui.changePage(destination);const html=t.document.getElementById('app').innerHTML,header=t.document.getElementById('workspace-active-profile');
  assert.ok(header,`Missing the active profile on ${destination}`);assert.equal((html.match(/id="workspace-active-profile"/g)||[]).length,1);
  assert.match(html,new RegExp('<header class="topbar">[\\s\\S]*id="workspace-active-profile"[\\s\\S]*</header>'));
  assert.match(html,/class="workspace-profile-title strip-title"/);const title=t.document.getElementById('workspace-profile-title');assert.equal(title.tagName,'SPAN');assert.equal(title.dataset.action,undefined);assert.equal(title.getAttribute('href'),null);assert.match(html,/data-active-kind="search" data-active-id="own-s1"/);assert.ok(html.includes(String(search.title).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')));
  assert.doesNotMatch(html,/class="active-strip(?:[ "-])/,'Page-local active strips must not duplicate the common header');
  assert.doesNotMatch(html,/A te otthonra munkatered/i,'Workspace pages omit the retired brand caption');
  const switcher=t.document.getElementById('workspace-profile-switch');assert.ok(switcher);assert.ok(header.contains(switcher));assert.equal(switcher.contains(title),false,'The title and chevron are separate targets');const summary=t.document.getElementById('workspace-profile-summary');assert.ok(summary.contains(title));assert.equal(summary.dataset.action,'active-criteria-summary');assert.equal(summary.disabled,false);assert.equal(switcher.tagName,'BUTTON');assert.equal(switcher.dataset.action,'activate');assert.equal(switcher.getAttribute('aria-haspopup'),'dialog');assert.equal(switcher.getAttribute('aria-describedby'),'workspace-profile-title');assert.match(html,/class="workspace-credit-balance"[^>]*data-page="credits"/);
 }
 const credits=t.model.getState().credits;
 await t.click({action:'activate'});assert.match(t.document.getElementById('modal-root').innerHTML,/data-activation-page="insights"/);
 await t.click({action:'activate-one',kind:'property',id:'own-p1',activationPage:'insights'});
 assert.equal(t.ctx.location.hash,'#insights');assert.equal(t.model.getState().active.kind,'property');assert.equal(t.model.getState().credits,credits);
 assert.equal(t.document.getElementById('workspace-active-profile').dataset.activeKind,'property');assert.equal(t.document.getElementById('workspace-active-profile').dataset.activeId,'own-p1');
 await t.ui.changePage('messages');await t.click({action:'activate-one',kind:'search',id:'own-s2',activationPage:'messages'});assert.equal(t.ctx.location.hash,'#messages');
 await t.ui.changePage('properties');await t.click({action:'activate-one',kind:'property',id:'own-p1'});assert.equal(t.ctx.location.hash,'#discover','Explicit profile-card activation still opens discovery');
});

test('switching the shared header updates its profile while preserving unsaved workspace forms and focus',async()=>{
 const t=await setup();await t.ui.changePage('settings');
 const form=t.document.getElementById('profile-form'),name=t.document.getElementById('f-name'),header=t.document.getElementById('workspace-active-profile'),button=t.document.getElementById('workspace-profile-switch');
 const sidebar=t.document.getElementById('sidebar'),incomingBadge=t.document.getElementById('incoming-nav-count'),matchesBadge=t.document.getElementById('matches-nav-count');
 assert.equal(incomingBadge.hidden,false);assert.equal(matchesBadge.hidden,false);
 name.value='Még nem mentett saját név';name.focus();inputEvent(t,name);
 await t.click({action:'activate'});await t.click({action:'activate-one',kind:'property',id:'own-p1',activationPage:'settings'});
 assert.equal(t.ctx.location.hash,'#settings');assert.equal(t.document.getElementById('profile-form'),form);assert.equal(t.document.getElementById('f-name'),name);assert.equal(name.value,'Még nem mentett saját név');assert.equal(form.dataset.unsaved,'true');
 assert.equal(t.document.getElementById('workspace-active-profile'),header);assert.equal(t.document.getElementById('workspace-profile-switch'),button);assert.equal(header.dataset.activeKind,'property');assert.equal(header.dataset.activeId,'own-p1');
 assert.equal(t.document.getElementById('sidebar'),sidebar);assert.equal(t.document.getElementById('matches-nav-count'),matchesBadge);assert.equal(matchesBadge.hidden,false);assert.equal(matchesBadge.textContent,'3 új');assert.equal(matchesBadge.classList.contains('is-inactive'),true);assert.equal(t.document.getElementById('matches-nav-button').getAttribute('aria-label'),'Kölcsönös érdeklődés, 3 új párosítás más profiljaidhoz');assert.equal(incomingBadge.textContent,'1 új');
 assert.equal(t.document.getElementById('workspace-profile-title').textContent,t.model.getState().properties.find(item=>item.id==='own-p1').title);assert.equal(t.document.getElementById('workspace-profile-label').textContent,'Aktív ingatlanod');
 assert.ok(t.document.getElementById('workspace-profile-icon').innerHTML.includes('src="'+propertyPhotoGallery.propertyPhotoThumbnail(t.model.getState().properties.find(item=>item.id==='own-p1').images[0])+'"'),'Activating a demo property updates the existing header with its actual main photo');
 button.focus();t.model.activate('search','own-s2');await t.ui.render({preserve:true});assert.equal(t.document.activeElement,button,'Refreshing the header never replaces its focused switch button');assert.equal(t.document.getElementById('f-name'),name);assert.equal(name.value,'Még nem mentett saját név');assert.equal(header.dataset.activeKind,'search');assert.equal(header.dataset.activeId,'own-s2');
 assert.doesNotMatch(t.document.getElementById('workspace-profile-icon').innerHTML,/<img\b/,'Switching to a search removes the previous property photo');
 assert.equal(t.document.getElementById('incoming-nav-count'),incomingBadge);assert.equal(incomingBadge.hidden,false);assert.equal(incomingBadge.textContent,'2 új');assert.equal(incomingBadge.classList.contains('is-inactive'),true);assert.equal(t.document.getElementById('incoming-nav-button').getAttribute('aria-label'),'Kapcsolatfelvételi kérelmek, 2 új kérelem más profiljaidhoz');assert.equal(t.document.getElementById('sidebar'),sidebar);
 t.model.activate('search','own-s1');await t.ui.changePage('messages');await t.click({action:'open-chat',id:'m1'});const chat=t.document.getElementById('chat-form');chat.values={message:'Még el nem küldött üzenet'};chat.dataset.unsaved='true';
 const chatHeader=t.document.getElementById('workspace-active-profile'),chatButton=t.document.getElementById('workspace-profile-switch');chatButton.focus();
 await t.click({action:'activate'});await t.click({action:'activate-one',kind:'search',id:'own-s1',activationPage:'messages'});
 assert.equal(t.document.getElementById('chat-form'),chat,'Selecting the already active profile preserves the current composer');assert.equal(chat.values.message,'Még el nem küldött üzenet');assert.equal(t.document.getElementById('workspace-active-profile'),chatHeader);
 await t.click({action:'activate'});await t.click({action:'activate-one',kind:'property',id:'own-p1',activationPage:'messages'});
 assert.equal(t.ctx.location.hash,'#messages');assert.equal(t.document.getElementById('chat-form'),null,'A composer from the previous profile cannot stay usable after activation');assert.equal(t.document.getElementById('workspace-active-profile').dataset.activeKind,'property');assert.equal(t.document.getElementById('workspace-active-profile').dataset.activeId,'own-p1');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/class="conversation-row /);
 assert.equal(t.document.getElementById('incoming-nav-count').hidden,false);assert.match(t.document.getElementById('app').innerHTML,/id="incoming-nav-count"[^>]*>1 új<\/span>/);assert.equal(t.document.getElementById('incoming-nav-button').getAttribute('aria-label'),'Kapcsolatfelvételi kérelmek, 1 új kérelem az aktív profilodhoz');assert.equal(t.document.getElementById('matches-nav-count').hidden,false);assert.equal(t.document.getElementById('matches-nav-count').classList.contains('is-inactive'),true);
});

test('same-page profile activation closes its acknowledged picker while preserving the workspace form',async context=>{
 for(const destination of ['incoming','matches','messages','settings','chat'])await context.test(destination,async()=>{
  const t=await setup(),page=destination==='chat'?'messages':destination;await t.ui.changePage(page);if(destination==='chat')await t.ui.openConversation('m1');const form=t.document.getElementById('profile-form'),name=t.document.getElementById('f-name');if(name){name.value='Megmaradó saját név';inputEvent(t,name);}
  await t.click({action:'activate'});assert.ok(t.document.currentModal);await t.click({action:'activate-one',kind:'search',id:'own-s2',activationPage:page});
  assert.equal(t.ctx.location.hash,'#'+page);assert.equal(t.document.currentModal,null,'Only the acknowledged activation picker closes on the same-page fast path');assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.equal(t.document.getElementById('workspace-active-profile').dataset.activeId,'own-s2');
  if(form){assert.equal(t.document.getElementById('profile-form'),form);assert.equal(t.document.getElementById('f-name'),name);assert.equal(name.value,'Megmaradó saját név');}
 });
});

test('a delayed same-page activation closes only its own picker after acknowledgement',async context=>{
 for(const replacement of ['none','modal','editor'])await context.test(replacement,async()=>{
  const local=createModel({getItem:()=>null,setItem(){}});let acknowledge;
  const t=await setup({hosted:true,authenticated:true,hash:'#incoming',apiOverrides:{getState:()=>local.getState(),incomingLikes:options=>local.incomingLikes(options),activate:async(kind,id)=>{await new Promise(resolve=>{acknowledge=resolve;});local.activate(kind,id);}}});
  await t.click({action:'activate'});const picker=t.document.currentModal,pending=t.click({action:'activate-one',kind:'search',id:'own-s2',activationPage:'incoming'});await settle();assert.equal(t.document.currentModal,picker,'The picker remains mounted until the activation is acknowledged');
  let replacementModal=null,editor=null,title=null;if(replacement==='modal'){t.ui.openModal('<h2>Újabb párbeszédablak</h2>');replacementModal=t.document.currentModal;}if(replacement==='editor'){t.ui.openEditor('search','own-s1');replacementModal=t.document.currentModal;editor=t.document.getElementById('entity-form');title=t.document.getElementById('f-title');title.value='Megmaradó szerkesztett cím';}
  acknowledge();await pending;await settle();assert.equal(t.ctx.location.hash,replacement==='editor'?'#editor/search/own-s1':'#incoming');assert.equal(local.getState().active.id,'own-s2');
  if(replacement==='none')assert.equal(t.document.currentModal,null);else{assert.equal(t.document.currentModal,replacementModal,'A later dialog belongs to another operation');if(editor){assert.equal(t.document.getElementById('entity-form'),editor);assert.equal(t.document.getElementById('f-title'),title);assert.equal(title.value,'Megmaradó szerkesztett cím');}else assert.match(t.document.getElementById('modal-root').innerHTML,/Újabb párbeszédablak/);}
 });
});

test('a same-page header activation retires an older form refresh before adopting the new active profile',async()=>{
 const baseline={...createModel({getItem:()=>null,setItem:()=>{}}).getState(),pendingIncomingLikeCount:5};let current=baseline,pauseNext=false,releaseOld;const signals=[];
 for(const row of baseline.profileActivity){row.pendingIncomingLikeCount=row.id===baseline.active.id?5:0;row.unseenIncomingLikeCount=row.id===baseline.active.id?5:0;row.unseenMatchCount=row.id===baseline.active.id?3:0;}
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:async options=>{if(pauseNext){pauseNext=false;const snapshot=current;signals.push(options.signal);return await new Promise(resolve=>{releaseOld=()=>resolve(snapshot);});}return current;},activate:async(kind,id)=>{current={...current,active:{kind,id},pendingIncomingLikeCount:0};}}});
 const form=t.document.getElementById('profile-form'),name=t.document.getElementById('f-name');name.value='Megőrzendő személyes adat';inputEvent(t,name);
 const sidebar=t.document.getElementById('sidebar'),incomingBadge=t.document.getElementById('incoming-nav-count'),matchesBadge=t.document.getElementById('matches-nav-count');
 assert.equal(incomingBadge.hidden,false);assert.match(t.document.getElementById('incoming-nav-button').getAttribute('aria-label'),/5 új kérelem/);assert.equal(matchesBadge.hidden,false);assert.match(t.document.getElementById('matches-nav-button').getAttribute('aria-label'),/3 új párosítás/);
 pauseNext=true;const older=t.ui.render({preserve:true});await settle();assert.equal(typeof releaseOld,'function');
 await t.click({action:'activate'});await t.click({action:'activate-one',kind:'property',id:'own-p1',activationPage:'settings'});
 assert.equal(signals[0].aborted,true,'An active-profile write cannot reuse a read that began with the old profile');assert.equal(t.document.getElementById('workspace-active-profile').dataset.activeId,'own-p1');
 for(const [id,badge,count] of [['incoming',incomingBadge,5],['matches',matchesBadge,3]]){assert.equal(t.document.getElementById(id+'-nav-count'),badge);assert.equal(badge.hidden,false);assert.equal(badge.textContent,String(count)+' új');assert.equal(badge.classList.contains('is-inactive'),true);assert.match(t.document.getElementById(id+'-nav-button').getAttribute('aria-label'),/más profiljaidhoz/);}
 releaseOld();await older;await settle();assert.equal(t.document.getElementById('workspace-active-profile').dataset.activeId,'own-p1','A late old-profile response cannot restore the previous header');assert.equal(t.document.getElementById('profile-form'),form);assert.equal(name.value,'Megőrzendő személyes adat');
 assert.equal(t.document.getElementById('f-name'),name);assert.equal(t.document.getElementById('sidebar'),sidebar);assert.equal(incomingBadge.hidden,false);assert.equal(matchesBadge.hidden,false);assert.equal(incomingBadge.classList.contains('is-inactive'),true);assert.equal(matchesBadge.classList.contains('is-inactive'),true);
});

test('acknowledged profile switches expose the new summary before a slow workspace refresh finishes',async context=>{
 for(const [action,kind,id,page] of [['activate-one','property','own-p1','discover'],['discover-property','property','own-p1','properties'],['discover-search','search','own-s2','searches']])await context.test(action,async()=>{
  const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState();let acknowledge,releaseRead,paused=false;const signals=[];
  const t=await setup({hosted:true,authenticated:true,hash:'#'+page,apiOverrides:{userId:baseline.user.id,getState:async options=>{const snapshot=local.getState();if(paused){signals.push(options.signal);return await new Promise(resolve=>{releaseRead=()=>resolve(snapshot);});}return snapshot;},activate:async(kind,id)=>{await new Promise(resolve=>{acknowledge=resolve;});local.activate(kind,id);paused=true;},matches:async options=>local.matches(options),recommendations:async options=>local.recommendations(options)}});
  if(action==='activate-one')await t.click({action:'activate'});
  const pendingModal=t.document.currentModal,switching=t.click({action,kind,id});await settle();
  try{
   const progress=t.document.getElementById('active-profile-progress');assert.ok(progress);assert.equal(progress.hidden,false);assert.equal(progress.getAttribute('role'),'dialog');assert.equal(progress.getAttribute('aria-modal'),'true');assert.equal(progress.bodyChild,true);assert.equal(t.document.currentModal,pendingModal,'Switching progress preserves the originating dialog while the request is pending');
   assert.deepEqual(t.ui.getModelState().active,baseline.active,'An unresolved activation must not optimistically change the cached active profile');
   acknowledge();await settle();assert.equal(typeof releaseRead,'function','The follow-up state read is deliberately suspended');
   await t.click({action:'active-criteria-summary'});
   assert.match(t.document.getElementById('modal-root').innerHTML,new RegExp('class="criteria-summary" data-kind="'+kind+'" data-id="'+id+'"'),'Opening the summary immediately after activation must use the acknowledged profile, even when it cancels the pending refresh');
   assert.equal(t.document.getElementById('workspace-active-profile').dataset.activeId,id);assert.deepEqual({...t.ui.getModelState().active},{kind,id});
   assert.equal(t.ui.getModelState().pendingIncomingLikeCount,0,'The new profile cannot inherit the previous profile\'s request count');assert.equal(signals[0].aborted,true);
  }finally{acknowledge?.();paused=false;releaseRead?.();await switching;await settle();}
  assert.deepEqual({...t.ui.getModelState().active},{kind,id},'A late response cannot restore the retired profile');
 });
});

test('switch progress preserves a working dialog, unsaved form and focus when a refresh observes an external change',async()=>{
 const t=await setup({captureTimers:true});await t.ui.changePage('settings');assert.equal(t.document.getElementById('active-profile-progress'),null);
 const name=t.document.getElementById('f-name'),form=t.document.getElementById('profile-form');name.value='Megőrzött saját név';inputEvent(t,name);
 t.ui.openModal('<h2>Folyamatban lévő munka</h2><input id="working-dialog-field" value="Megőrzött szöveg">');
 const modal=t.document.currentModal,field=t.document.getElementById('working-dialog-field');field.focus();const focusCount=t.document.focusEvents.length;
 t.model.activate('property','own-p1');await t.ui.render({preserve:true});
 const progress=t.document.getElementById('active-profile-progress');assert.equal(progress.hidden,false);assert.equal(progress.bodyChild,true);assert.equal(t.document.currentModal,modal);assert.equal(t.document.getElementById('working-dialog-field'),field);assert.equal(field.value,'Megőrzött szöveg');assert.equal(t.document.activeElement,progress);assert.equal(t.document.focusEvents.length,focusCount+1);
 assert.equal(t.document.getElementById('profile-form'),form);assert.equal(name.value,'Megőrzött saját név');
 assert.match(progress.innerHTML,/data-profile-side="old" data-profile-kind="search" data-profile-id="own-s1"/);assert.match(progress.innerHTML,/data-profile-side="new" data-profile-kind="property" data-profile-id="own-p1"/);assert.match(progress.innerHTML,/active-profile-switch-photo/);
 for(const key of ['Escape','Tab','ArrowRight']){let prevented=false;await t.document.handlers.keydown({key,target:field,preventDefault(){prevented=true;}});assert.equal(prevented,true);assert.equal(t.document.currentModal,modal);assert.equal(progress.hidden,false);assert.equal(t.document.activeElement,progress);}
 await t.click({page:'credits'});assert.equal(t.ctx.location.hash,'#settings');assert.equal(t.document.currentModal,modal,'Underlying actions cannot navigate or close the working dialog');
 field.focus();await t.document.handlers.focusin({target:field});assert.equal(t.document.activeElement,progress,'Programmatic focus cannot escape into the underlying form');
 const dismissals=t.timers.filter(timer=>timer.delay>2000&&timer.delay<=2200);assert.equal(dismissals.length,1);await t.ui.render({preserve:true});assert.equal(t.timers.filter(timer=>timer.delay>2000&&timer.delay<=2200).length,1,'The same observed profile cannot restart the announcement');
 dismissals[0].callback();assert.equal(progress.hidden,true);assert.equal(t.document.currentModal,modal);assert.equal(t.document.activeElement,field);
});

test('same-profile activation has no switching progress and logout clears an outstanding announcement',async()=>{
 const t=await setup({captureTimers:true}),active=t.model.getState().active;await t.click({action:'activate-one',...active});assert.equal(t.document.getElementById('active-profile-progress'),null);
 await t.click({action:'activate-one',kind:'property',id:'own-p1'});const progress=t.document.getElementById('active-profile-progress');assert.equal(progress.hidden,false);
 await t.click({action:'disconnect'});assert.equal(progress.hidden,true);t.runTimers();assert.equal(progress.hidden,true);assert.equal(t.ctx.location.hash,'#landing');
});

test('first activation and observed empty-to-active refresh load the profile without a switching overlay',async()=>{
 for(const explicit of [true,false]){
  const raw=accountFixture(raw=>{raw.active=null;}),t=await setup({initialRaw:raw,captureTimers:true,hash:'#settings'});
  assert.equal(t.document.getElementById('active-profile-progress'),null);
  if(explicit)await t.click({action:'activate-one',kind:'property',id:'own-p1',activationPage:'settings'});
  else{t.model.activate('property','own-p1');await t.ui.render({preserve:true});}
  assert.equal(t.ui.getModelState().active.id,'own-p1');assert.equal(t.document.getElementById('workspace-active-profile').dataset.activeId,'own-p1');
  assert.equal(t.document.getElementById('active-profile-progress'),null);assert.equal(t.document.body.style.overflow,'');assert.equal(t.timers.filter(timer=>timer.delay===2200).length,0);
 }
});

test('workspace navigation places current-profile statistics below notifications before owned listings',async()=>{
 const t=await setup(),html=t.document.getElementById('app').innerHTML;
 assert.match(html,/Kapcsolatfelvételi kérelmek/);assert.match(html,/Pénzügyeim/);assert.match(html,/Kereséseim/);assert.doesNotMatch(html,/Téged kedveltek|Krediteim|Keresési igény/);
 const sidebar=html.match(/<aside class="sidebar"[^>]*>([\s\S]*?)<\/aside>/)?.[1];assert.ok(sidebar);assert.doesNotMatch(sidebar,/Magánszemély|Ingatlanközvetítő/,'The account footer does not expose a permanent role caption');assert.ok(sidebar.indexOf('data-page="notifications"')<sidebar.indexOf('data-page="insights"'));assert.ok(sidebar.indexOf('data-page="insights"')<sidebar.indexOf('data-page="searches"'));
 for(const [page,name]of [['incoming','inbox'],['matches','connections'],['insights','chart']]){const button=sidebar.match(new RegExp('<button[^>]*data-page="'+page+'"[^>]*>([\\s\\S]*?)<\\/button>'))?.[1];assert.ok(button);assert.match(button,/<svg/);assert.doesNotMatch(button,/M20\.8 4\.6/,'Contact-oriented menus no longer use the heart');}
});
test('the header separates profile selection from the criteria summary and landing stays private',async()=>{
 for(const hash of ['#discover','#landing']){
  const t=await setup({hash});await settle();const snapshot=t.model.getState(),kind=snapshot.active.kind,own=snapshot.searches.find(item=>item.id===snapshot.active.id),href=publicListingHelpers.listingHref(kind,own.publicListingKey),html=t.document.getElementById('app').innerHTML;
  if(hash==='#discover'){const title=t.document.getElementById('workspace-profile-title'),control=t.document.getElementById('workspace-profile-switch');assert.equal(title.tagName,'SPAN');assert.equal(title.getAttribute('href'),null);assert.equal(control.dataset.action,'activate');await t.click({action:control.dataset.action});assert.equal(t.ctx.location.hash,hash);assert.match(t.document.getElementById('modal-root').innerHTML,/data-activation-page="discover"/);assert.doesNotMatch(t.document.getElementById('modal-root').innerHTML,/class="criteria-summary"/);assert.deepEqual(t.model.getState(),snapshot,'Opening the header picker does not activate, save or bill');await t.click({action:'close'});await t.click({action:t.document.getElementById('workspace-profile-summary').dataset.action});assert.doesNotMatch(t.document.getElementById('app').innerHTML,/class="tabs-row discovery-toolbar"|class="filter-button"/);const summary=t.document.getElementById('modal-root').innerHTML;assert.match(summary,/class="criteria-summary-title"><a class="own-profile-link"/);assert.ok(summary.includes('href="'+href+'" data-action="own-profile"'));}else{assert.doesNotMatch(html,/data-action="own-profile"/);assert.match(html,/id="landing-discover"[^>]*href="#discover"|href="#discover"[^>]*id="landing-discover"/);}
  await t.click({action:'own-profile',kind,id:own.id});await settle();assert.equal(t.ctx.location.pathname,href);assert.match(t.document.getElementById('app').innerHTML,/Ez a saját keresésed/);assert.deepEqual(t.model.getState().active,snapshot.active);assert.equal(t.model.getState().credits,snapshot.credits);assert.equal(t.model.getState().decisions.length,snapshot.decisions.length);
  t.ctx.history.back();await settle();assert.equal(t.ctx.location.hash,hash);
 }
 const guarded=await setup(),before=guarded.ctx.location.pathname;await guarded.click({action:'own-profile',kind:'property',id:'p1'});assert.equal(guarded.ctx.location.pathname,before,'A forged or stale foreign id cannot use the owned-profile shortcut');
});
test('own listing actions use that profiles unread count and editor before selecting its messages list',async()=>{
 for(const [kind,id] of [['property','own-p1'],['search','own-s2']]){
  const local=createModel({getItem:()=>null,setItem(){}}),activations=[];let reads=0;
  const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>{reads++;const snapshot=local.getState();for(const row of snapshot.profileActivity)row.unreadMessageCount=row.kind===kind&&row.id===id?8:3;return snapshot;},activate:async(kind,id)=>{activations.push({kind,id});local.activate(kind,id);},matches:options=>local.matches(options),recommendations:options=>local.recommendations(options)}});
  await t.click({action:'own-profile',kind,id});await settle();const snapshot=t.ui.getModelState(),own=(kind==='property'?snapshot.properties:snapshot.searches).find(item=>item.id===id),before=structuredClone(snapshot.active),readBeforeEdit=reads;
  const html=t.document.getElementById('app').innerHTML,button=html.match(/<button\b[^>]*data-action="public-listing-own-messages"[^>]*>[\s\S]*?<\/button>/)?.[0];
  assert.ok(button);assert.match(button,new RegExp(`data-kind="${kind}" data-id="${id}"`));assert.match(button,/class="connection-unread-badge profile-activity-badge is-inactive is-new" aria-label="8 olvasatlan üzenet">8 új<\/span>/);assert.equal(activations.length,0);
  await t.click({action:'public-listing-own-edit',kind,id});assert.equal(t.document.getElementById('f-title').value,own.title);assert.deepEqual({...t.ui.getModelState().active},before);assert.equal(reads,readBeforeEdit,'The detail has already loaded a fresh owned state for its editor');
  await t.click({action:'editor-cancel'});await t.click({action:'public-listing-own-messages',kind,id});await settle();
  assert.deepEqual(activations,[{kind,id}]);assert.deepEqual({...t.ui.getModelState().active},{kind,id});assert.equal(t.ctx.location.hash,'#messages');assert.equal(t.document.getElementById('chat-form'),null,'The own action opens the list without selecting or reading a conversation');
  await t.click({action:'own-profile',kind,id});await settle();assert.match(t.document.getElementById('app').innerHTML,/connection-unread-badge profile-activity-badge is-active is-new" aria-label="8 olvasatlan üzenet">8 új<\/span>/);await t.click({action:'public-listing-own-stats',kind,id});await settle();
  assert.equal(t.ctx.location.hash,'#insights');assert.ok(t.document.getElementById('app').innerHTML.includes(`data-${kind==='property'?'property':'search'}-id="${id}"`));assert.equal(t.document.getElementById('insights-property'),null);assert.deepEqual(activations,[{kind,id}],'An already selected own profile needs no second activation');
  if(kind==='search')assert.doesNotMatch(t.document.getElementById('app').innerHTML,/feedback-package-panel|data-action="feedback-packages"/);
 }
});
test('owned editor cancellation and saving restore the exact clean listing URL and its original history state',async context=>{
 for(const kind of ['property','search'])for(const action of ['cancel','save'])await context.test(kind+' '+action,async()=>{
  const t=await setup({hash:'#settings',initialRaw:configuredCriteriaRaw(kind)}),before=t.model.getState(),id=kind==='property'?'own-p1':'own-s1',own=before[kind==='property'?'properties':'searches'].find(row=>row.id===id),href=publicListingHelpers.listingHref(kind,own.publicListingKey),writes=[],save=t.model.saveEntity;
  await t.click({action:'own-profile',kind,id});await settle();assert.equal(t.ctx.location.pathname,href);assert.equal(t.ctx.history.state?.otthonraListingNavigation?.from,'/#settings','The owned detail has a real workspace return destination');
  const originalState={...t.ctx.history.state,listingHistoryProbe:{origin:'settings',selectedPhoto:2}},originalUrl=href+'?view=profile&from=settings';t.ctx.history.replaceState(originalState,'',originalUrl);const originalStateJson=JSON.stringify(t.ctx.history.state);
  t.model.saveEntity=(...args)=>{writes.push(args);return save(...args);};await t.click({action:'public-listing-own-edit',kind,id});assert.equal(t.ctx.location.hash,`#editor/${kind}/${id}`);assert.ok(t.document.getElementById('onboarding-page'));assert.equal(t.document.getElementById('entity-form').dataset.editing,'true');
  const description='A saját részletes hirdetésből módosított leírás.';t.document.getElementById('f-description').value=description;
  if(action==='save'){await advanceEditor(t,5);await submitEditor(t);}else await t.click({action:'editor-cancel'});await settle();
  assert.equal(t.ctx.location.pathname+t.ctx.location.search+t.ctx.location.hash,originalUrl);assert.equal(JSON.stringify(t.ctx.history.state),originalStateJson,'Returning from the editor preserves the listing back-navigation receipt and unrelated history metadata');assert.equal(t.document.getElementById('entity-form'),null);assert.ok(t.document.getElementById('public-listing'));assert.match(t.document.getElementById('app').innerHTML,/public-listing-own-notice/);assert.doesNotMatch(t.document.getElementById('modal-root').innerHTML,/data-action="discover-(?:property|search)"/);
  assert.equal(writes.length,action==='save'?1:0);if(action==='save'){assert.equal(writes[0][0],kind);assert.equal(writes[0][2],id);assert.equal(writes[0][1].description,description);assert.equal(writes[0][3]?.creationRequestId,undefined,'An existing profile update never uses a creation receipt');assert.match(t.document.getElementById('toast').textContent,/módosításokat elmentettük/);}const after=t.model.getState();assert.deepEqual(after.active,before.active);assert.equal(after.credits,before.credits);assert.equal(after[kind==='property'?'properties':'searches'].length,before[kind==='property'?'properties':'searches'].length);
  await t.click({action:'public-listing-back'});await settle();assert.equal(t.ctx.location.pathname+t.ctx.location.search+t.ctx.location.hash,'/#settings','Listing Back returns to the original workspace rather than reopening the editor');assert.ok(t.document.getElementById('profile-form'));assert.equal(t.document.getElementById('entity-form'),null);
 });
});
test('own listing controls reject foreign, mismatched, archived and stale profiles',async()=>{
 for(const retirement of ['foreign','other-own','kind','missing','archived','route']){
  const t=await setup();await t.click({action:'own-profile',kind:'property',id:'own-p1'});await settle();const own=t.ui.getModelState().properties.find(item=>item.id==='own-p1'),before=structuredClone(t.model.getState().active);
  const target={kind:'property',id:'own-p1'};
  if(retirement==='foreign')target.id='p1';if(retirement==='other-own')target.id='own-p2';if(retirement==='kind')target.kind='search';if(retirement==='missing')delete target.id;if(retirement==='archived')own.archived=true;if(retirement==='route')t.ctx.location.hash='#settings';
  const path=t.ctx.location.pathname,hash=t.ctx.location.hash;
  for(const action of ['public-listing-own-edit','public-listing-own-messages','public-listing-own-stats'])await t.click({action,...target});
  assert.equal(t.document.currentModal,null,retirement);assert.equal(t.ctx.location.pathname,path,retirement);assert.equal(t.ctx.location.hash,hash,retirement);assert.deepEqual(t.model.getState().active,before,retirement);
 }
});
test('own listing activation finishing after navigation or a session change cannot open stale work',async()=>{
 for(const action of ['messages','stats'])for(const retirement of ['route','session','modal']){
  const local=createModel({getItem:()=>null,setItem(){}});let acknowledge;
  const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:()=>local.getState(),matches:options=>local.matches(options),activate:async(kind,id)=>{await new Promise(resolve=>{acknowledge=resolve;});local.activate(kind,id);}}});
  await t.click({action:'own-profile',kind:'property',id:'own-p1'});await settle();const pending=t.click({action:'public-listing-own-'+action,kind:'property',id:'own-p1'});await settle();assert.equal(typeof acknowledge,'function');
  if(retirement==='route')await t.ui.changePage('settings');
  else if(retirement==='session')t.regionStorage.set('otthonra.api','replacement-account-session');
  else t.ui.openModal('<h2>Új folyamat</h2>');
  const hash=t.ctx.location.hash,path=t.ctx.location.pathname,modal=t.document.currentModal;acknowledge();await pending;await settle();assert.equal(t.ctx.location.hash,hash);assert.equal(t.ctx.location.pathname,path);assert.equal(t.document.currentModal,modal);assert.equal(t.document.getElementById('chat-form'),null);
  if(retirement==='route')assert.ok(t.document.getElementById('profile-form'));
 }
});
test('modified incoming title and overlay links keep native navigation while a card remains an app action',async()=>{
 const t=await setup({initialRaw:incomingFixture()});await t.click({page:'incoming'});const item=t.model.incomingLikes().items[0],href=publicListingHelpers.listingHref(item.kind,item.publicListingKey),before=t.model.getState();
 const card={tagName:'ARTICLE',dataset:{action:'incoming-details',kind:item.kind,id:item.id}};
 for(const overlay of [false,true])for(const modifier of [{ctrlKey:true},{metaKey:true},{shiftKey:true},{altKey:true},{button:1}]){
  const anchor={tagName:'A',dataset:overlay?{}:{...card.dataset},getAttribute:name=>name==='href'?href:null};anchor.closest=selector=>selector==='a[href]'?anchor:overlay?card:anchor;
  const event={target:anchor,button:0,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},...modifier};await t.document.handlers.click(event);
  assert.equal(event.defaultPrevented,false,'A real public anchor retains native modified-click behavior');assert.equal(t.ctx.location.hash,'#incoming');assert.deepEqual(t.model.getState().active,before.active);assert.deepEqual(t.model.getState().decisions,before.decisions);assert.equal(t.model.getState().credits,before.credits);
 }
 card.closest=selector=>selector==='a[href]'?null:card;await t.document.handlers.click({target:card,ctrlKey:true,preventDefault(){}});await settle();assert.equal(t.ctx.location.pathname,href,'A non-anchor card still follows its normal in-app action');assert.equal(t.ctx.history.state.otthonraListingNavigation.from,'/#incoming');
});
test('buyer like opens mutual-match dialog; seller activation and recommendation debit exactly two credits',async()=>{const t=await setup();await t.click({action:'like'});assert.match(t.document.getElementById('modal-root').innerHTML,/Kölcsönös az érdeklődés/);assert.equal(t.model.getState().credits,24);await t.click({action:'activate-one',kind:'property',id:'own-p1'});assertDockCost(t.document.getElementById('app').innerHTML,2);await t.click({action:'like'});assert.equal(t.model.getState().credits,22);assert.equal(t.model.getState().ledger.filter(x=>x.type==='seller_like').length,1);});
test('discovery identifies an already received interest for either role without another request',async()=>{
 for(const kind of ['search','property']){
  const t=await setup();if(kind==='property')await t.click({action:'activate-one',kind,id:'own-p1'});const first=t.ui.getRecommendations()[0];assert.equal(first.likedYou,true);assert.match(t.document.getElementById('app').innerHTML,/class="decision-incoming-request"[^>]*data-action="incoming-request-info"[^>]*data-request-context="discover"/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/discovery-incoming-interest/);const before=t.model.getState();await t.click({action:'pass'});assert.equal(t.model.getState().credits,before.credits);assert.equal(t.ui.getRecommendations()[0]?.likedYou||false,false);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/class="[^"]*discovery-incoming-interest"/);
 }
});
test('floating request tabs appear only for a valid pending interest and never decide or charge while rendering',async context=>{
 for(const kind of ['search','property'])for(const [name,change,pending]of [['pending',{},true],['ordinary',{likedYou:false},false],['missing identity',{incomingDecisionId:null},false],['expired',{isExpired:true},false],['answered',{myDecision:'passed'},false],['matched',{matchId:'existing-match'},false]])await context.test(kind+' '+name,async()=>{
  const local=createModel({getItem:()=>null,setItem(){}});if(kind==='property')local.activate(kind,'own-p1');const seed={...local.feed()[0],...change};let writes=0;const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:()=>local.getState(),recommendations:()=>({items:[seed],stage:'exact'}),decide:async()=>{writes++;throw new Error('Rendering cannot submit an interest.');}}}),html=t.document.getElementById('app').innerHTML;
  assert.equal(html.includes('class="decision-incoming-request"'),pending,name);assert.equal(html.includes('discovery-incoming-interest'),false,'Discovery does not repeat the actionable request tab in its hero');if(pending){assert.match(html,/data-request-context="discover"/);assert.match(html,/decision-incoming-sender/);assert.match(html,/fel szeretné venni/);assert.match(html,/veled a kapcsolatot\. Elfogadod\?/);assert.match(html,/Köszönöm, nem,<br>\s*lássuk a következőt!/);assert.match(html,/Elfogadom, vegyük fel<br>\s*a kapcsolatot!/);}assert.equal(writes,0);assert.equal(t.ui.getModelState().credits,local.getState().credits);
 });
});
test('request dates omit times except for a still-valid deadline within the final day',async()=>{
 const t=await setup(),now=Date.parse('2026-12-21T12:34:56Z'),sentAt='2026-12-07T18:35:12Z',date=value=>new Intl.DateTimeFormat('hu-HU',{year:'numeric',month:'long',day:'numeric'}).format(new Date(value)),timed=value=>new Intl.DateTimeFormat('hu-HU',{year:'numeric',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value));
 for(const remaining of [86400001,86400000,3600000,1,0,-1]){
  const expiresAt=new Date(now+remaining).toISOString(),actual=t.ui.incomingRequestTimes({likedAt:sentAt,expiresAt},now);assert.equal(actual.sentAt,date(sentAt));assert.equal(actual.expiresAt,remaining>0&&remaining<=86400000?timed(expiresAt):date(expiresAt));
 }
 assert.equal(t.ui.incomingRequestTimes({likedAt:sentAt},now).expiresAt,timed(Date.parse(sentAt)+14*86400000),'The displayed fallback uses the immutable original fourteen-day deadline');assert.equal(t.ui.requestTimestamp('invalid'),'');
});
test('person popup dismissal restores its captured request while retired or replaced contexts never return',async context=>{
 for(const retirement of ['none','route','route-return','profile','profile-return','session','source','source-replaced','replacement','programmatic'])await context.test(retirement,async()=>{
  const t=await setup(),item=t.ui.getRecommendations()[0];assert.ok(item.incomingDecisionId);const before=t.model.getState();await t.click({action:'incoming-request-info',requestContext:'discover',kind:item.kind,id:item.id});assert.ok(t.document.getElementById('incoming-request-dialog'));
  const parent=t.document.getElementById('incoming-request-sender'),markup=t.document.getElementById('modal-root').innerHTML.match(/<button[^>]*class="owner-first-name [^"]*"[^>]*>/)?.[0];assert.ok(markup);const sender=new Element('request-sender-name',t.document,markup);sender.closest=selector=>selector==='#incoming-request-sender'?parent:selector==='[data-page],[data-action]'?sender:null;await t.document.handlers.click({target:sender,preventDefault(){},stopPropagation(){}});await settle();assert.match(t.document.getElementById('modal-root').innerHTML,/person-info-popup/);assert.equal(t.document.getElementById('incoming-request-dialog'),null);
  if(retirement==='route')t.ctx.location.hash='#settings';else if(retirement==='route-return'){t.ctx.location.hash='#settings';await t.windowEvents.hashchange();t.ctx.location.hash='#discover';await t.windowEvents.hashchange();}else if(retirement==='profile')t.ui.getModelState().active={kind:'search',id:'own-s2'};else if(retirement==='profile-return'){t.model.activate('search','own-s2');await t.ui.render({preserve:true});t.model.activate(before.active.kind,before.active.id);await t.ui.render({preserve:true});}else if(retirement==='session')t.regionStorage.set('otthonra.api','replacement-request-session');else if(retirement==='source')t.ui.getRecommendations()[0].incomingDecisionId='changed-request';else if(retirement==='source-replaced')t.ui.getRecommendations()[0]={...item,incomingDecisionId:'replacement-request'};else if(retirement==='replacement')t.ui.openModal('<h2>Másik folyamat</h2>');
  if(retirement==='programmatic')t.ui.closeModal();else if(retirement!=='replacement')await t.click({action:'close'});await settle();
  assert.equal(!!t.document.getElementById('incoming-request-dialog'),retirement==='none','Only explicit dismissal of the current same-pair person popup returns to its request');if(retirement==='replacement')assert.match(t.document.getElementById('modal-root').innerHTML,/Másik folyamat/);assert.deepEqual(t.model.getState().decisions,before.decisions);assert.equal(t.model.getState().credits,before.credits);
 });
});
test('a request whose source identity changes in place cannot answer or bill another request',async()=>{
 for(const field of ['id','incomingDecisionId']){
  const t=await setup(),item=t.ui.getRecommendations()[0],before=t.model.getState(),writes=[],decide=t.model.decide;await t.click({action:'incoming-request-info',requestContext:'discover',kind:item.kind,id:item.id});t.model.decide=(...args)=>{writes.push(args);return decide.apply(t.model,args);};item[field]='replacement-'+field;
  await t.click({action:'incoming-request-accept'});await settle();assert.equal(t.document.getElementById('incoming-request-dialog'),null);assert.deepEqual(writes,[]);assert.deepEqual(t.model.getState().decisions,before.decisions);assert.equal(t.model.getState().credits,before.credits);
 }
});
test('a definitively rejected request-popup response closes the stale source without deciding the replacement card',async()=>{
 const local=createModel({getItem:()=>null,setItem(){} }),snapshot=local.getState(),cards=local.feed(),original=cards.find(row=>row.likedYou),replacement=cards.find(row=>row.id!==original.id);assert.ok(original?.incomingDecisionId);assert.ok(replacement);
 let rejected=false;const attempts=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:()=>snapshot,recommendations:async()=>({active:snapshot.active,items:[rejected?replacement:original],stage:'exact'}),decide:async(item,liked)=>{attempts.push({id:item.id,liked});rejected=true;throw Object.assign(new Error('A kérelem időközben megváltozott.'),{status:409});}}});
 await t.click({action:'incoming-request-info',requestContext:'discover',kind:original.kind,id:original.id});assert.ok(t.document.getElementById('incoming-request-dialog'));
 await t.click({action:'incoming-request-pass'});await settle();
 assert.deepEqual(attempts,[{id:original.id,liked:false}]);assert.equal(t.ui.getRecommendations()[0].id,replacement.id);assert.equal(t.document.getElementById('incoming-request-dialog'),null,'A reconciled discovery source cannot leave its old decision popup actionable');
 await t.click({action:'incoming-request-accept'});assert.equal(attempts.length,1,'An old popup action cannot submit an interest for the replacement');assert.equal(t.model.getState().credits,snapshot.credits);
});
test('accepting a partial received request on its detail keeps the exact current pair despite a better own profile',async()=>{
 const raw=incomingFixture(),current=raw.searches.find(row=>row.id==='own-s1'),better=raw.searches.find(row=>row.id==='own-s2');current.maxPrice=60;current.publicMaxPrice=null;Object.assign(better,{...current,id:better.id,title:'Jobban illő saját keresésem',maxPrice:100});
 const local=createModel({getItem:()=>JSON.stringify(raw),setItem(){}}),item=local.incomingLikes().items.find(row=>row.id==='p1'),entry=local.getListingEntry('property',item.publicListingKey,{forDecision:true});
 assert.ok(item.incomingDecisionId);assert.equal(item.isExact,false);assert.ok(entry.alternatives.some(row=>row.profile.id===better.id&&row.score>item.score),'The fixture genuinely offers a higher-scoring owned search');
 const t=await setup({initialRaw:raw,hash:'#listing/property/'+item.publicListingKey}),before=t.model.getState(),lookups=[],activations=[],writes=[],getEntry=t.model.getListingEntry,activate=t.model.activate,decide=t.model.decide;
 t.model.getListingEntry=(...args)=>{lookups.push(args);return getEntry.apply(t.model,args);};t.model.activate=(...args)=>{activations.push(args);return activate.apply(t.model,args);};t.model.decide=(...args)=>{writes.push(args);return decide.apply(t.model,args);};
 assert.ok(t.document.getElementById('public-listing'));
 await t.click({action:'incoming-request-info',requestContext:'listing',kind:'property',id:item.id});assert.ok(t.document.getElementById('incoming-request-dialog'));await t.click({action:'incoming-request-accept'});await settle();
 assert.equal(writes.length,1);assert.deepEqual(writes[0][0].pair,item.pair);assert.equal(writes[0][1],true);assert.equal(writes[0][2].listingKey,item.publicListingKey);assert.deepEqual(lookups,[],'An explicit request acceptance never looks up an alternative profile');assert.deepEqual(activations,[]);assert.deepEqual(t.model.getState().active,before.active);
 const accepted=t.model.getState().decisions.filter(row=>row.actorKind==='search'&&row.propertyId===item.pair.propertyId&&row.searchId===item.pair.searchId);assert.equal(accepted.length,1);assert.equal(accepted[0].liked,true);assert.equal(t.model.getState().decisions.some(row=>row.actorKind==='search'&&row.propertyId===item.pair.propertyId&&row.searchId===better.id),false);assert.equal(t.model.getState().credits,before.credits);assert.doesNotMatch(t.document.getElementById('modal-root').innerHTML,/public-listing-better-profile-dialog/);
});
test('passing removes a candidate persistently without a text confirmation',async()=>{const t=await setup(),id=t.model.feed()[0].id;await t.click({action:'pass'});assert.equal(t.model.feed().some(x=>x.id===id),false);assert.equal(t.model.getState().credits,24);assert.equal(t.document.getElementById('discovery-interest-feedback'),null);});
test('every navigation page renders, settings inputs have unique IDs',async()=>{const t=await setup();for(const page of ['matches','messages','properties','searches','credits','settings']){await t.click({page});assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Nem érhető el a munkatér/);}const html=t.document.getElementById('app').innerHTML;const ids=[...html.matchAll(/(?:^|\s)id="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,'all IDs within settings must be unique');assert.match(html,/for="api-email"/);});
test('new search form creates a saved entity and profile form persists changes',async()=>{const t=await setup();await t.click({page:'searches'});await t.click({action:'new',kind:'search'});let form=t.document.getElementById('entity-form');await chooseLocation(t,'district:Budapest:11');form.values={title:'Kertvárosi terveink',type:'Lakás',minPrice:'30',maxPrice:'65',minArea:'40',maxArea:'75',minRooms:'2',maxRooms:'4',description:'Zöld környezetben keresünk.',moveIn:'Rugalmas'};await submitEntity(t,form.values);await settle();assert.equal(t.model.getState().searches.some(x=>x.title==='Kertvárosi terveink'),true);await t.click({page:'settings'});form=t.document.getElementById('profile-form');form.values={firstName:'Anna',lastName:'Teszt',email:'anna@test.hu',phone:'+36 30 123 4567'};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(t.model.getState().user.name,'Teszt Anna');});
test('message overview summarizes the current and every other live profile while the popup preserves sorted individual profiles',async()=>{
 const baseline=createModel({getItem:()=>null,setItem(){}}).getState(),active=baseline.active,other=baseline.profileActivity.find(row=>row.kind!==active.kind);
 baseline.searches.find(row=>row.id===active.id).title='Saját <keresés> & hosszú profilcím';
 for(const row of baseline.profileActivity){row.unreadMessageCount=row.id===active.id?3:row.id===other.id?8:0;row.conversationCount=row.id===active.id?2:row.id===other.id?4:0;}
 const chats=createModel({getItem:()=>null,setItem(){}}).matches({activeOnly:true});
 const t=await setup({hosted:true,authenticated:true,hash:'#messages',apiOverrides:{getState:()=>structuredClone(baseline),matches:()=>chats}}),html=t.document.getElementById('app').innerHTML;
 const overview=html.match(/<div id="activity-profile-overview"[\s\S]*?<\/section>/)?.[0];assert.ok(overview);assert.equal((overview.match(/data-profile-summary=/g)||[]).length,2);assert.match(overview,/Ez a keresésed/);assert.doesNotMatch(overview,/Saját &lt;keresés&gt;|activity-profile-summary-title|activity-profile-summary-link|Továbbiak megtekintése/);assert.match(overview,/is-active is-new[^>]*>3 új<\/span>/);assert.match(overview,/is-active is-total[^>]*>2 összesen<\/span>/);assert.match(overview,/is-inactive is-new[^>]*>8 új<\/span>/);assert.match(overview,/is-inactive is-total[^>]*>4 összesen<\/span>/);assert.ok(html.indexOf('<h1>Üzenetek</h1>')<html.indexOf('id="activity-profile-overview"'));
 assert.equal((html.match(/class="message-profile-card /g)||[]).length,0,'The list contains only the two summary cards');
 await t.click({action:'message-profiles'});const popup=t.document.getElementById('modal-root').innerHTML,cards=[...popup.matchAll(/<button\b[^>]*class="message-profile-card [^"]*"[^>]*>[\s\S]*?<\/button>/g)].map(match=>match[0]);
 assert.equal(cards.length,baseline.searches.length+baseline.properties.length);assert.match(popup,/<h2>Hirdetéseid beszélgetései<\/h2>/);assert.match(cards[0],/Saját &lt;keresés&gt; &amp; hosszú profilcím/);assert.match(cards[0],new RegExp(`data-id="${active.id}"`));assert.match(cards[0],/aria-pressed="true"/);assert.match(cards[1],new RegExp(`data-id="${other.id}"`));
 await t.click({action:'close'});await t.click({action:'open-chat',id:'m1'});assert.ok(t.document.getElementById('chat-form'));assert.equal(t.document.getElementById('activity-profile-overview'),null,'An opened chat uses the shared header');
});

test('incoming, matched and message overviews show independent zero-safe counts and category popups preserve sorting',async context=>{
 for(const category of ['incoming','matches','messages'])await context.test(category,async()=>{
  const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),active=snapshot.active,keys=activityPresentation.ACTIVITY_COUNT_FIELDS[category];snapshot.searches.push({...snapshot.searches[0],id:'zero-search',title:'Aktivitás nélküli keresés'});snapshot.profileActivity.push({...snapshot.profileActivity.find(item=>item.kind==='search'),id:'zero-search'});const inactive=snapshot.profileActivity.filter(item=>item.id!==active.id),other=inactive[0],total=inactive[1],zero=inactive[2],lower={...snapshot.profileActivity.find(item=>item.kind==='search'),id:'lower-total-search'};snapshot.searches.unshift({...snapshot.searches[0],id:lower.id,title:'Kevesebb korábbi aktivitás'});snapshot.profileActivity.push(lower);for(const row of snapshot.profileActivity){row[keys.fresh]=0;row[keys.total]=0;}Object.assign(snapshot.profileActivity.find(item=>item.id===active.id),{[keys.total]:3});Object.assign(other,{[keys.fresh]:2,[keys.total]:7});Object.assign(total,{[keys.total]:9});Object.assign(lower,{[keys.total]:4});
  const t=await setup({hosted:true,authenticated:true,hash:'#'+category,captureAnimationFrames:true,apiOverrides:{getState:()=>structuredClone(snapshot),matches:options=>local.matches(options),incomingLikes:options=>local.incomingLikes(options)}}),html=t.document.getElementById('app').innerHTML,overview=html.match(/<div id="activity-profile-overview"[\s\S]*?<\/section>/)?.[0];assert.ok(overview);assert.match(overview,new RegExp('data-activity-page="'+category+'"'));assert.equal((overview.match(/data-profile-summary=/g)||[]).length,2);assert.match(overview,/is-active is-new is-zero-new[^>]*>0 új<\/span>/);assert.match(overview,/is-active is-total[^>]*>3 összesen<\/span>/);assert.match(overview,/is-inactive is-new[^>]*>2 új<\/span>/);assert.match(overview,/is-inactive is-total[^>]*>20 összesen<\/span>/);
  const title={incoming:'Hirdetéseid kapcsolatfelvételi kérelmei',matches:'Hirdetéseid párosításai',messages:'Hirdetéseid beszélgetései'}[category];assert.ok(html.includes('class="activity-profile-picker" aria-label="'+title+'"'));t.ui.openMessageProfiles(category);const popup=t.document.getElementById('modal-root').innerHTML,cards=[...popup.matchAll(/<button[^>]*class="message-profile-card [^"]*"[^>]*>[\s\S]*?<\/button>/g)].map(match=>match[0]);assert.ok(popup.includes('<h2>'+title+'</h2>'));assert.equal(cards.length,snapshot.properties.length+snapshot.searches.length);for(const [index,row]of [active,other,total,lower,zero].entries())assert.match(cards[index],new RegExp('data-id="'+row.id+'"'));assert.match(cards[2],/is-inactive is-total[^>]*>9<\/span>/);assert.match(cards[4],/profile-activity-badge[^>]* hidden/);
 });
});

test('activity overview is omitted for zero or one live profile even if archived profiles have unread activity',async()=>{
 const baseline=createModel({getItem:()=>null,setItem(){}}).getState();
 for(const count of [0,1]){
  const snapshot=structuredClone(baseline);snapshot.searches=snapshot.searches.map(item=>({...item,archived:count===0||item.id!==snapshot.active.id}));snapshot.properties=snapshot.properties.map(item=>({...item,archived:true}));if(!count)snapshot.active=null;for(const row of snapshot.profileActivity)row.unreadMessageCount=6;
  const t=await setup({hosted:true,authenticated:true,hash:'#messages',apiOverrides:{getState:()=>snapshot,matches:()=>[]}});assert.equal(t.document.getElementById('activity-profile-overview'),null);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/class="activity-profile-picker"/);
 }
});

test('activity overview keeps an honest unselected card when several profiles have no active selection',async()=>{
 const snapshot=createModel({getItem:()=>null,setItem(){}}).getState();snapshot.active=null;snapshot.profileActivity=[];let activations=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#messages',apiOverrides:{getState:()=>structuredClone(snapshot),matches:()=>[],activate:()=>{activations++;}}}),html=t.document.getElementById('app').innerHTML;assert.equal((html.match(/data-profile-summary=/g)||[]).length,2);assert.match(html,/activity-profile-summary is-unselected/);assert.match(html,/Nincs aktív hirdetésed/);assert.equal((html.match(/>0 új<\/span>/g)||[]).length,2);assert.equal((html.match(/>0 összesen<\/span>/g)||[]).length,2);assert.equal(activations,0);assert.doesNotMatch(source,/function (?:measureMessageProfileStrip|mountMessageProfileStrip)\(|messageProfileStripCleanup/);
});

test('header activation chooser omits zero categories while retaining fresh and total badges',async()=>{
 const snapshot=createModel({getItem:()=>null,setItem(){}}).getState();for(const row of snapshot.profileActivity)for(const fields of Object.values(activityPresentation.ACTIVITY_COUNT_FIELDS)){row[fields.fresh]=0;row[fields.total]=0;}
 const active=snapshot.profileActivity.find(row=>row.kind===snapshot.active.kind&&row.id===snapshot.active.id);active.unreadMessageCount=2;active.conversationCount=3;active.pendingIncomingLikeCount=4;
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:()=>structuredClone(snapshot)}});t.ui.openActivation();const html=t.document.getElementById('modal-root').innerHTML;
 assert.equal((html.match(/data-profile-activity=/g)||[]).length,2);assert.match(html,/is-active is-new[^>]*data-profile-activity="messages">2 új üzenet/);assert.match(html,/is-active is-total[^>]*data-profile-activity="incoming">4 kapcsolatfelvételi kérelem/);assert.doesNotMatch(html,/data-profile-activity="matches"|>0 (?:üzenet|kapcsolatfelvételi kérelem|kölcsönös érdeklődés)/);assert.match(html,/<span class="activation-profile-badges" hidden><\/span>/,'An empty mount remains available for a later counter patch');
});

test('the chat composer follows the visible keyboard viewport and retires its measurements with the exact chat',()=>{
 const code=source.slice(source.indexOf('let chatComposerViewportCleanup='),source.indexOf('function updateMessageProfilePicker(){'));
 function harness(){
  const styles=()=>({setProperty(name,value){this[name]=value;}}),viewportListeners=new Map(),windowListeners=new Map(),frames=new Map(),observers=[];let serial=0;
  const panel={style:styles(),getBoundingClientRect:()=>({left:320,width:640})},history={getBoundingClientRect:()=>({top:180})},form={dataset:{},style:styles(),closest:selector=>selector==='.messages-chat-view'?panel:null,getBoundingClientRect:()=>({height:56})};let mounted=form;
  const viewport={height:500,offsetTop:80,addEventListener:(name,callback)=>viewportListeners.set(name,callback),removeEventListener:(name,callback)=>{if(viewportListeners.get(name)===callback)viewportListeners.delete(name);}};
  const ctx=vm.createContext({model:{},state:{active:{kind:'search',id:'s1'}},page:'messages',routeLocation:{hash:'#messages/chat/m1'},session:'session-a',onboardingSessionKey:()=>ctx.session,sameActive:(a,b)=>a?.id===b?.id&&a?.kind===b?.kind,visualViewport:viewport,innerHeight:900,document:{getElementById:id=>id==='chat-form'?mounted:id==='chat-messages'?history:null},window:{addEventListener:(name,callback)=>windowListeners.set(name,callback),removeEventListener:(name,callback)=>{if(windowListeners.get(name)===callback)windowListeners.delete(name);}},requestAnimationFrame:callback=>{frames.set(++serial,callback);return serial;},cancelAnimationFrame:id=>frames.delete(id),ResizeObserver:class{constructor(callback){this.callback=callback;this.disconnected=false;observers.push(this);}observe(){}disconnect(){this.disconnected=true;}}});
  vm.runInContext(code+';globalThis.composerTest={mount:mountChatComposerViewport,cleanup:()=>chatComposerViewportCleanup?.()};',ctx);ctx.composerTest.mount();
  return{ctx,form,panel,viewport,viewportListeners,windowListeners,frames,observers,replace(){mounted={...form,style:styles()};},flush(){const pending=[...frames.values()];frames.clear();for(const callback of pending)callback();}};
 }
 const h=harness();assert.equal(h.form.style['--chat-composer-bottom'],'320px','The form clears the part of the layout viewport hidden by the keyboard');assert.equal(h.form.style['--chat-composer-left'],'321px');assert.equal(h.form.style['--chat-composer-width'],'638px');assert.equal(h.panel.style['--chat-composer-height'],'56px');assert.equal(h.panel.style['--chat-history-available'],'344px');
 h.viewport.height=330;h.viewport.offsetTop=20;h.viewportListeners.get('resize')();h.viewportListeners.get('scroll')();h.windowListeners.get('scroll')();assert.equal(h.frames.size,1,'Viewport events share one pending layout measurement');h.flush();assert.equal(h.form.style['--chat-composer-bottom'],'550px');assert.equal(h.panel.style['--chat-history-available'],'114px','The keyboard also reduces readable history above the composer');
 h.viewportListeners.get('resize')();h.ctx.composerTest.cleanup();assert.equal(h.frames.size,0);assert.equal(h.viewportListeners.size,0);assert.equal(h.windowListeners.size,0);assert.ok(h.observers.every(observer=>observer.disconnected),'Leaving the chat releases all viewport observers');
 for(const fence of ['route','profile','session','form','retired']){
  const stale=harness(),before={...stale.form.style};if(fence==='route')stale.ctx.routeLocation.hash='#messages';else if(fence==='profile')stale.ctx.state.active.id='s2';else if(fence==='session')stale.ctx.session='session-b';else if(fence==='form')stale.replace();else stale.form.dataset.retired='true';
  stale.viewport.height=100;stale.viewportListeners.get('resize')();stale.flush();assert.deepEqual({...stale.form.style},before,`An old ${fence} scope cannot reposition the current composer`);stale.ctx.composerTest.cleanup();
 }
});

test('matched conversations show only the active profile and link only the counterpart inside each conversation',async()=>{
 const t=await setup(),rows=t.model.matches({activeOnly:true}),userId=t.model.getState().user.id;
 await t.click({page:'messages'});let html=t.document.getElementById('app').innerHTML;
 assert.match(html,/class="conversation-row /);assert.match(html,/class="conversation-context"/);
 for(const button of html.matchAll(/<button\b[^>]*class="conversation [^"]*"[^>]*>([\s\S]*?)<\/button>/g))assert.doesNotMatch(button[1],/<button\b|advertiser-info/,'Conversation selection never nests an account-type button');
 for(const row of rows){const kind=row.property.ownerId===userId?'search':'property',entity=row[kind];assert.equal(html.includes('href="#messages/chat/'+encodeURIComponent(row.id)+'"'),row.messages.length>0,'An inbox listing title targets its own existing conversation');assert.equal(html.includes(entity.title),row.messages.length>0);}
 assert.doesNotMatch(html,/data-profile-side="own"|Saját keresésed|Saját ingatlanod|Másik fél keresése|Másik fél ingatlana/);assert.match(html,/data-profile-side="counterpart"/);
 assert.match(html,/conversation-listing-card/);assert.match(html,/conversation-listing-cover/);assert.match(html,/conversation-listing-location/);assert.match(html,/conversation-listing-facts/);
 const contact=rows.find(row=>row.id==='m1').partner;assert.ok(html.includes('href="tel:'+phoneNumberHelpers.normalizeHungarianPhone(contact.phone)+'"'));assert.ok(html.includes('href="mailto:'+contact.email+'"'));assert.doesNotMatch(html,/class="conversation-kind"/);assert.match(html,/conversation-listing-link[\s\S]*?conversation-person-label[\s\S]*?conversation-contact-actions[\s\S]*?conversation-listing-location/,'The named contact and native quick links follow the advertisement title');
 assert.doesNotMatch(html,/class="chat"|id="chat-messages"|id="chat-form"/);await t.click({action:'open-chat',id:'m1'});html=t.document.getElementById('app').innerHTML;assert.match(html,/class="chat" aria-label="Aktuális beszélgetés"/);assert.match(html,/id="chat-messages"[^>]*role="log"/);assert.doesNotMatch(html,/class="conversation-row |id="activity-profile-overview"/);assert.match(html,/chat-header[\s\S]*?conversation-person-label[\s\S]*?conversation-contact-actions/);assert.ok(html.includes('href="tel:'+phoneNumberHelpers.normalizeHungarianPhone(contact.phone)+'"'));assert.ok(html.includes('href="mailto:'+contact.email+'"'));
 assert.ok(html.includes(publicListingHelpers.listingHref('property',rows.find(row=>row.id==='m1').property.publicListingKey)),'Inside the open conversation the counterpart title retains its public listing link');
 await t.click({page:'matches'});html=t.document.getElementById('app').innerHTML;
 const active=t.model.getState().active;
 for(const row of rows){const kind=row.property.ownerId===userId?'search':'property',entity=row[kind];assert.equal(html.includes(`class="matched-listing-link" href="${publicListingHelpers.listingHref(kind,entity.publicListingKey)}"`),row[active.kind].id===active.id);assert.ok(html.includes(row.partner.name),'The authorized full contact name remains visible in the matched card');}
 const cards=[...html.matchAll(/<article\b[^>]*class="[^"]*\bconnection-card\b[^"]*\bmatched-listing-card\b[^>]*>([\s\S]*?)<\/article>/g)];assert.equal(cards.length,rows.length);
 for(const [index,card]of cards.entries()){
  const row=rows[index],kind=row.property.ownerId===userId?'search':'property',entity=row[kind];
  assert.match(card[1],/connection-card-top[\s\S]*?owner-info[\s\S]*?incoming-match-score/,'A matched card uses the same owner-and-score header as an incoming card');assert.match(card[1],/entity-card-content[\s\S]*?m²[\s\S]*?szoba/);
  assert.match(card[1],/class="connection-quick-actions"/);assert.ok(card[1].includes(`data-action="open-chat" data-id="${row.id}"`));assert.match(card[1],/>Üzenetek<\/span>/);assert.match(card[1],/>Hívás<\/span>/);assert.match(card[1],/>Email<\/span>/);
  assert.ok(card[1].includes(`href="tel:${phoneNumberHelpers.normalizeHungarianPhone(row.partner.phone)}"`));assert.ok(card[1].includes(`href="mailto:${row.partner.email}"`));assert.equal(/connection-unread-badge/.test(card[1]),row.unread>0);
  assert.doesNotMatch(card[1],/incoming-like|incoming-pass|report-account|decision-dock|mutual-contact-panel|data-action="contact"/);
  assert.ok(card[1].includes(`data-action="connection-score" data-kind="${kind}" data-id="${entity.id}" data-match-id="${row.id}"`));assert.ok(card[1].includes('aria-label="'+matchingPresentationHelpers.matchScoreTitle(row.score,active.kind)+'"'),'Mutual cards use the evaluated score and current perspective, never a fabricated percentage');
 }
 await t.click({action:'matched-details',id:rows[0].id});await settle();assert.ok(t.ctx.location.pathname.startsWith('/ingatlan/'));assert.match(t.document.getElementById('app').innerHTML,/public-listing-mutual-dock/);await t.click({action:'public-listing-back'});await settle();assert.equal(t.ctx.location.hash,'#matches');
 t.model.activate('search','own-s2');await t.click({page:'matches'});html=t.document.getElementById('app').innerHTML;
 assert.doesNotMatch(html,/class="match-card /);assert.match(html,/Még nincs olyan ingatlantulajdonos, akivel kölcsönös az érdeklődés az aktuális keresésedet illetően\./);
 await t.click({page:'messages'});html=t.document.getElementById('app').innerHTML;
 for(const row of rows)assert.ok(!html.includes(`data-id="${row.id}"`),'Another active profile cannot list or select a previous-profile conversation');
 assert.equal(t.document.getElementById('chat-form'),null);
 await t.click({action:'open-chat',id:rows[0].id});assert.equal(t.model.getState().active.id,'own-s2','A stale inbox control cannot reactivate a different owned profile');assert.equal(t.document.getElementById('chat-form'),null);
 t.model.activate('search','own-s1');await t.ui.render();html=t.document.getElementById('app').innerHTML;
 for(const row of rows)assert.equal(html.includes(`data-id="${row.id}"`),row.messages.length>0,'Switching back restores actual conversation history without inventing empty conversations');
});

test('matched quick actions sanitize authorized contact URIs and keep zero or unknown scores honest',async()=>{
 const local=createModel({getItem:()=>null,setItem(){} }),base=local.matches({activeOnly:true})[0],cases=[
  {...base,id:'safe-contact',score:0,compatibilityScore:0,unread:7,partner:{...base.partner,phone:'06 (30) 123-4567',email:'partner+otthon@example.hu'}},
  {...base,id:'missing-contact',score:null,compatibilityScore:null,unread:0,partner:{name:'Nincs elérhetőség'}},
  {...base,id:'injected-contact',score:45,unread:-1,partner:{...base.partner,phone:'+36301234567?body=secret',email:'partner@example.hu?bcc=other@example.hu'}},
  {...base,id:'encoded-contact',score:62,unread:0,partner:{...base.partner,phone:'+36301234567\r\n',email:'partner%0d%0abcc@example.hu'}}
 ];
 const t=await setup({hosted:true,authenticated:true,hash:'#matches',apiOverrides:{getState:()=>local.getState(),matches:()=>cases}}),html=t.document.getElementById('app').innerHTML,cards=[...html.matchAll(/<article\b[^>]*class="[^"]*\bmatched-listing-card\b[^>]*>([\s\S]*?)<\/article>/g)].map(match=>match[1]);
 assert.equal(cards.length,cases.length);assert.match(cards[0],/href="tel:\+36301234567"/);assert.match(cards[0],/href="mailto:partner%2Botthon@example.hu"/);assert.match(cards[0],/connection-unread-badge" aria-label="7 olvasatlan üzenet">7 új<\/span>/);assert.ok(cards[0].includes('aria-label="'+matchingPresentationHelpers.matchScoreTitle(0,'search')+'"'));
 assert.doesNotMatch(cards[1],/incoming-match-score|connection-unread-badge|href="(?:tel:|mailto:)/);assert.equal((cards[1].match(/class="connection-quick-action is-unavailable"/g)||[]).length,2);
 assert.doesNotMatch(cards[2],/href="(?:tel:|mailto:)|connection-unread-badge/);assert.equal((cards[2].match(/aria-disabled="true"/g)||[]).length,2);assert.doesNotMatch(cards[3],/href="mailto:/);
 const anchor={dataset:{action:'connection-contact'},closest(){return this;}},event={target:anchor,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;}};await t.document.handlers.click(event);assert.equal(event.defaultPrevented,false,'A direct contact anchor keeps its native URI action');assert.equal(t.ctx.location.hash,'#matches');assert.equal(t.document.getElementById('modal-root').innerHTML,'');
});

test('matched card messages select the exact conversation and show only its remaining unread badges',async()=>{
 const t=await setup();await t.click({page:'matches'});const rows=t.model.matches({activeOnly:true}),selected=rows.at(-1),before=t.model.getState();
 await t.click({action:'open-chat',id:selected.id});assert.equal(t.ctx.location.hash,'#messages/chat/'+selected.id);assert.equal(t.document.getElementById('chat-messages').dataset.matchId,selected.id);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/class="conversation-row /);assert.deepEqual(t.model.getState().active,before.active);assert.equal(t.model.getState().credits,before.credits);
 await t.click({page:'matches'});const html=t.document.getElementById('app').innerHTML,card=[...html.matchAll(/<article\b[^>]*class="[^"]*\bmatched-listing-card\b[^>]*data-id="([^"]+)"[^>]*>([\s\S]*?)<\/article>/g)].find(match=>match[1]===selected.id);assert.ok(card);assert.doesNotMatch(card[2],/connection-unread-badge/);
});

test('a late conversation read cannot restore a previous active profile inbox',async()=>{
 const local=createModel({getItem:()=>null,setItem(){} }),signals=[];let pause=false,release;
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/m1',apiOverrides:{userId:local.getState().user.id,getState:async()=>local.getState(),activate:async(kind,id)=>local.activate(kind,id),matches:async(options={})=>{assert.equal(options.activeOnly,true,'The API must filter active-profile rows before returning conversations');const snapshot=local.matches(options);if(pause){pause=false;signals.push(options.signal);return await new Promise(resolve=>{release=()=>resolve(snapshot);});}return snapshot;}}});
 assert.ok(t.document.getElementById('chat-form'));pause=true;const older=t.ui.render({preserve:true});await settle();assert.equal(typeof release,'function');
 await t.click({action:'activate-one',kind:'property',id:'own-p1',activationPage:'messages'});assert.equal(t.document.getElementById('chat-form'),null);assert.equal(t.ctx.location.hash,'#messages');
 assert.equal(signals[0].aborted,true);release();await older;await settle();
 assert.equal(t.document.getElementById('workspace-active-profile').dataset.activeId,'own-p1');assert.equal(t.document.getElementById('chat-form'),null);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/class="conversation-row /);
});

test('mutual interest confirmation uses contact artwork, exact product copy and a shared aligned action row',async()=>{
 const t=await setup();await t.click({action:'like'});const html=t.document.getElementById('modal-root').innerHTML;
 assert.match(html,/<h2>Kölcsönös az érdeklődés!<\/h2>/);assert.match(html,/<p>Beszéljétek meg a következő lépést!<\/p>/);
 assert.match(html,/class="match-connection-art"/);assert.match(html,/data-icon="contact"/);assert.match(html,/class="match-celebrate-actions"/);
 const matchId=html.match(/data-action="open-chat" data-id="([^"]+)"/)?.[1],partner=t.model.matches({activeOnly:true}).find(row=>row.id===matchId)?.partner;assert.ok(partner?.phone&&partner.email);
 assert.ok(html.includes('href="tel:'+partner.phone+'"'));assert.ok(html.includes('href="mailto:'+partner.email+'"'));assert.match(html,/Üzenet küldése/);
 assert.doesNotMatch(html,/match-hearts|Egymásra találtatok|megismerhetitek egymást|Kezdődjön a beszélgetés/);
 await t.click({action:'open-chat',id:matchId});assert.equal(t.ctx.location.hash,'#messages/chat/'+matchId);assert.ok(t.document.getElementById('chat-form'));
 await t.click({action:'contact',id:matchId});const contact=t.document.getElementById('modal-root').innerHTML;assert.ok(contact.includes('href="tel:'+partner.phone+'"'));assert.ok(contact.includes('href="mailto:'+partner.email+'"'));assert.match(contact,/Üzenet küldése/);
});

test('matched conversation accepts a message through the chat form',async()=>{const t=await setup();await t.click({action:'open-chat',id:'m1'});const form=t.document.getElementById('chat-form');form.values={message:'Vasárnap délután megfelel a megtekintés?'};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(t.model.matches().find(m=>m.id==='m1').messages.at(-1).text,'Vasárnap délután megfelel a megtekintés?');assert.match(t.document.getElementById('app').innerHTML,/Vasárnap délután megfelel/);});
test('a successful chat send dismisses unchanged input focus and exposes working contact choices above the history',async()=>{
 const t=await setup();await t.click({action:'open-chat',id:'m1'});const form=t.document.getElementById('chat-form'),input=t.document.getElementById('chat-message-input'),match=t.model.matches({activeOnly:true}).find(row=>row.id==='m1');
 const intro=t.document.getElementById('app').innerHTML.match(/<div class="chat-start">([\s\S]*?)<\/strong>/)?.[0]||'';assert.match(intro,/class="chat-start-contact-actions"/);assert.ok(intro.includes('href="tel:'+phoneNumberHelpers.normalizeHungarianPhone(match.partner.phone)+'"'));assert.ok(intro.includes('href="mailto:'+match.partner.email+'"'));assert.match(intro,/<strong>Kölcsönös az érdeklődés!<\/strong>/);
 input.value='Új üzenet, amit küldés után látni szeretnék';form.values={message:input.value};input.focus();const before=t.document.focusEvents.length;
 await form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(input.value,'');assert.notEqual(t.document.activeElement,input);assert.equal(t.document.focusEvents.length,before,'A successful send never reopens the input keyboard');assert.ok(t.document.getElementById('chat-messages').innerHTML.includes('Új üzenet, amit küldés után látni szeretnék'));
});
test('a rejected chat send retains the typed message and existing input focus',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),snapshot=local.getState(),match=local.matches({activeOnly:true})[0];
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/'+match.id,apiOverrides:{getState:()=>snapshot,matches:()=>[match],sendMessage:()=>{throw new Error('Az üzenetet most nem sikerült elküldeni.');}}}),form=t.document.getElementById('chat-form'),input=t.document.getElementById('chat-message-input');
 input.value='Sikertelen küldés után is megmarad';form.values={message:input.value};input.focus();await form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(input.value,'Sikertelen küldés után is megmarad');assert.equal(t.document.activeElement,input);assert.equal(t.document.getElementById('chat-form'),form);
});

test('messages list contains only real exchanges, sorted by actual latest message with numeric unread counts',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),base=local.matches({activeOnly:true}),at='2026-12-12T10:00:00Z';let reads=0;
 const rows=[{...base[0],messages:[{id:'later-z',senderId:base[0].partner.id,text:'Legfrissebb kapott',createdAt:at,readAt:null},{id:'older',senderId:snapshot.user.id,text:'Régebbi küldött',createdAt:'2026-12-11T10:00:00Z'}],unread:7},{...base[1],messages:[{id:'later-a',senderId:snapshot.user.id,text:'Új küldött',createdAt:at}],unread:0},{...base[2],messages:[],unread:0}];
 const t=await setup({hosted:true,authenticated:true,hash:'#messages',captureAnimationFrames:true,apiOverrides:{getState:()=>snapshot,matches:options=>{assert.equal(options.activeOnly,true);return structuredClone(rows);},markRead:()=>{reads++;throw new Error('Inbox history is never read');}}}),html=t.document.getElementById('app').innerHTML;
 assert.deepEqual([...html.matchAll(/data-conversation-id="([^"]+)"/g)].map(match=>match[1]),[base[0].id,base[1].id]);assert.match(html,/Legfrissebb kapott/);assert.doesNotMatch(html,/Régebbi küldött/);assert.match(html,/<time class="conversation-time" datetime="2026-12-12T10:00:00Z"/);assert.match(html,/id="conversation-unread-m1"[^>]*>7 új<\/span>/);
 assert.equal(t.document.getElementById('chat-form'),null);assert.equal(t.document.getElementById('chat-messages'),null);t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(reads,0);
 const title=rows[0].property.title,name=rows[0].partner.name;assert.ok(html.indexOf(title)<html.indexOf('class="conversation-person-label"'));assert.ok(html.includes(name));
 assert.match(html,/<a class="conversation-listing-link" href="#messages\/chat\/m1" data-action="open-chat" data-id="m1">/,'The inbox title targets its own chat');assert.match(html,/<div class="conversation-message-preview"><span class="conversation-preview">Legfrissebb kapott<\/span><\/div>/,'Only the latest actual text is grouped as the message preview');
});

test('new message searches all active matches and an empty match enters the inbox only after its first send',async()=>{
 const t=await setup({captureAnimationFrames:true,captureTimers:true}),empty=t.model.matches({activeOnly:true}).find(row=>!row.messages.length),state=t.model.getState();await t.click({page:'messages'});
 assert.doesNotMatch(t.document.getElementById('app').innerHTML,new RegExp('data-conversation-id="'+empty.id+'"'));await t.click({action:'new-message'});let modal=t.document.getElementById('modal-root').innerHTML;
 for(const row of t.model.matches({activeOnly:true}))assert.ok(modal.includes('data-action="start-chat" data-id="'+row.id+'"'));
 const query=t.document.getElementById('new-message-search');assert.notEqual(t.document.activeElement,query);for(const timer of t.timers.filter(row=>row.delay===30))timer.callback();assert.notEqual(t.document.activeElement,query,'Opening a new-message picker never raises the mobile keyboard');query.value=empty.partner.name;query.handlers.input({currentTarget:query});modal=t.document.getElementById('new-message-results').innerHTML;assert.ok(modal.includes('data-id="'+empty.id+'"'));
 query.value='Nincs ilyen hirdetés 987';query.handlers.input({currentTarget:query});assert.equal(t.document.getElementById('new-message-results').innerHTML,'');assert.equal(t.document.getElementById('new-message-empty').hidden,false);
 query.value='';query.handlers.input({currentTarget:query});await t.click({action:'start-chat',id:empty.id});assert.equal(t.ctx.location.hash,'#messages/chat/'+empty.id);assert.equal(t.document.getElementById('chat-messages').dataset.matchId,empty.id);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/data-conversation-id=/);assert.deepEqual(t.model.getState().active,state.active);assert.equal(t.model.getState().credits,state.credits);
 const form=t.document.getElementById('chat-form'),input=t.document.getElementById('chat-message-input');input.value='Első üzenet';form.values={message:input.value};await form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(t.document.getElementById('chat-form'),form,'Sending preserves the mounted composer');assert.equal(input.value,'');assert.match(t.document.getElementById('chat-messages').innerHTML,/Első üzenet/);
 await t.click({action:'messages-back'});assert.equal(t.ctx.location.hash,'#messages');assert.match(t.document.getElementById('app').innerHTML,new RegExp('data-conversation-id="'+empty.id+'"'));assert.equal(t.document.getElementById('chat-form'),null);
});

test('chat routes restore the exact conversation through browser Back and preserve the same composer on refresh',async()=>{
 const t=await setup({captureAnimationFrames:true});await t.click({page:'messages'});await t.click({action:'open-chat',id:'m1'});const form=t.document.getElementById('chat-form'),input=t.document.getElementById('chat-message-input');input.value='Félbehagyott gondolat';inputEvent(t,input);input.focus();
 await t.ui.render({preserve:true});await t.click({action:'open-chat',id:'m1'});assert.equal(t.document.getElementById('chat-form'),form);assert.equal(t.document.getElementById('chat-message-input'),input);assert.equal(input.value,'Félbehagyott gondolat');assert.equal(t.document.activeElement,input);
 t.ctx.history.back();await settle();assert.equal(t.ctx.location.hash,'#messages');assert.equal(t.document.getElementById('chat-form'),null);assert.equal(form.dataset.retired,'true');assert.equal(input.disabled,true);
 const direct=await setup({hash:'#messages/chat/m2'});assert.equal(direct.document.getElementById('chat-messages').dataset.matchId,'m2');assert.ok(direct.document.getElementById('chat-form'));
 for(const hash of ['#messages/chat/%E0%A4%A','#messages/chat/a%2Fb','#messages/chat/a%5Cb','#messages/chat/','#messages/chat/missing']){const invalid=await setup({hash});assert.equal(invalid.document.getElementById('chat-form'),null,hash);assert.match(invalid.document.getElementById('app').innerHTML,/Ez a beszélgetés nem érhető el/);}
});

test('an acknowledged sent message updates only its conversation and preserves a newer unsent draft',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),rows=local.matches({activeOnly:true}),match=rows[0],calls=[],reads=[];let finish,finishHistory,held=false;
 for(const row of rows){row.messages=row.messages.map(message=>({...message,readAt:message.readAt||'2026-12-13T09:00:00Z'}));row.unread=0;}
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/'+match.id,captureAnimationFrames:true,apiOverrides:{getState:()=>{calls.push('state');return snapshot;},matches:options=>{calls.push('matches');if(!held)return structuredClone(rows);assert.equal(options.activeOnly,true);assert.equal(options.messageMode,'full');assert.equal(options.matchId,match.id);return new Promise(resolve=>{finishHistory=()=>resolve(structuredClone(rows));});},sendMessage:(id,text)=>{calls.push('send');assert.equal(id,match.id);return new Promise(resolve=>{finish=()=>{const message={id:'sent-receipt',matchId:id,senderId:snapshot.user.id,text,createdAt:'2026-12-13T10:00:00Z',readAt:null};rows[0].messages.push(message);held=true;resolve(message);};});},markRead:(id,ids)=>{reads.push([...ids]);return {matchId:id,unread:0};}}});
 calls.length=0;const form=t.document.getElementById('chat-form'),input=t.document.getElementById('chat-message-input');input.value='Első beküldött gondolat';form.values={message:input.value};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();input.value='Következő, még be nem küldött gondolat';inputEvent(t,input);input.focus();rows[0].messages.push({id:'reply-during-send',senderId:match.partner.id,text:'Válasz az elküldés ideje alatt',createdAt:'2026-12-13T09:59:59Z',readAt:null});rows[0].unread=1;finish();await settle();
 assert.deepEqual(calls,['send','matches'],'Only the exact conversation is revalidated after its accepted write');assert.equal(typeof finishHistory,'function');assert.ok(t.document.getElementById('chat-message-sent-receipt'),'The accepted send paints before the optional history read completes');assert.equal(t.document.getElementById('chat-message-reply-during-send'),null);assert.deepEqual(reads,[]);finishHistory();await settle();
 assert.ok(t.document.getElementById('chat-message-reply-during-send'));assert.equal((t.document.getElementById('chat-messages').innerHTML.match(/id="chat-message-sent-receipt"/g)||[]).length,1);assert.equal(t.document.getElementById('chat-form'),form);assert.equal(t.document.getElementById('chat-message-input'),input);assert.equal(input.value,'Következő, még be nem küldött gondolat');assert.equal(t.document.activeElement,input);assert.equal(form.dataset.unsaved,'true');assert.doesNotMatch(t.document.getElementById('chat-messages').innerHTML,/Következő, még be nem küldött gondolat/);assert.deepEqual(reads,[]);t.runAnimationFrame();t.runAnimationFrame();await settle();assert.deepEqual(reads,[['reply-during-send']]);assert.equal(t.document.getElementById('conversation-unread-'+match.id).hidden,true);
});

test('an older in-flight conversation snapshot cannot remove an acknowledged sent message',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),rows=local.matches({activeOnly:true}),match=rows[0],pending=[];let hold=false;
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/'+match.id,captureAnimationFrames:true,apiOverrides:{getState:()=>snapshot,matches:options=>hold?new Promise(resolve=>{const captured=structuredClone(rows);pending.push({signal:options.signal,finish:()=>resolve(captured)});}):structuredClone(rows),sendMessage:(_id,text)=>({id:'protected-sent-receipt',senderId:snapshot.user.id,text,createdAt:'2026-12-13T10:00:00Z',readAt:null})}});
 hold=true;const older=t.ui.render({preserve:true});await settle();assert.equal(pending.length,1);const form=t.document.getElementById('chat-form');form.values={message:'A régi válasznál frissebb üzenet'};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.ok(t.document.getElementById('chat-message-protected-sent-receipt'));assert.equal(pending.length,2);assert.equal(pending[0].signal.aborted,true);pending[1].finish();await settle();pending[0].finish();await older;await settle();assert.ok(t.document.getElementById('chat-message-protected-sent-receipt'));assert.equal(t.document.getElementById('chat-form'),form);
});

test('a newer sent receipt retires its older exact history read without losing either accepted message',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),rows=local.matches({activeOnly:true}),match=rows[0],pending=[],sends=[];let hold=false;
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/'+match.id,captureAnimationFrames:true,apiOverrides:{getState:()=>snapshot,matches:options=>{if(!hold)return structuredClone(rows);assert.equal(options.activeOnly,true);assert.equal(options.messageMode,'full');assert.equal(options.matchId,match.id);return new Promise(resolve=>{const captured=structuredClone(rows);pending.push({signal:options.signal,finish:()=>resolve(captured)});});},sendMessage:(id,text)=>{const message={id:'sequenced-send-'+(sends.length+1),matchId:id,senderId:snapshot.user.id,text,createdAt:'2026-12-13T10:00:0'+sends.length+'Z',readAt:null};sends.push(message);rows[0].messages.push(message);return message;}}});
 hold=true;const form=t.document.getElementById('chat-form'),input=t.document.getElementById('chat-message-input');for(const text of ['Első elfogadott üzenet','Második elfogadott üzenet']){input.value=text;form.values={message:text};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();}
 assert.equal(sends.length,2);assert.equal(pending.length,2);assert.equal(pending[0].signal.aborted,true);pending[1].finish();await settle();pending[0].finish();await settle();for(const message of sends)assert.ok(t.document.getElementById('chat-message-'+message.id));assert.equal(t.document.getElementById('chat-form'),form);assert.equal(t.ui.getMatches().find(row=>row.id===match.id).messages.filter(message=>message.id.startsWith('sequenced-send-')).length,2);
});

test('an optional post-send history failure never replays or rejects an accepted message',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),rows=local.matches({activeOnly:true}),match=rows[0];let hold=false,sends=0,reads=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/'+match.id,captureAnimationFrames:true,apiOverrides:{getState:()=>snapshot,matches:()=>{if(hold){reads++;throw new Error('Optional history is temporarily unavailable');}return structuredClone(rows);},sendMessage:(_id,text)=>{sends++;return {id:'accepted-before-read-error',senderId:snapshot.user.id,text,createdAt:'2026-12-13T10:00:00Z',readAt:null};}}});
 hold=true;const form=t.document.getElementById('chat-form'),input=t.document.getElementById('chat-message-input');input.value='Már elmentett üzenet';form.values={message:input.value};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(sends,1);assert.equal(reads,1);assert.ok(t.document.getElementById('chat-message-accepted-before-read-error'));assert.equal(t.document.getElementById('chat-form'),form);assert.doesNotMatch(t.document.getElementById('toast').textContent,/Optional history/);assert.equal(input.disabled,false);
});

test('a held post-send history snapshot cannot restore a locally acknowledged unread message',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),rows=local.matches({activeOnly:true}),match=rows[0],readCalls=[];let hold=false,finishHistory;
 rows[0].messages=[{id:'read-during-post-send',senderId:match.partner.id,text:'Már látható, olvasásra váró üzenet',createdAt:'2026-12-13T09:00:00Z',readAt:null}];rows[0].unread=1;
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/'+match.id,captureAnimationFrames:true,apiOverrides:{getState:()=>snapshot,matches:()=>{if(!hold)return structuredClone(rows);const captured=structuredClone(rows);return new Promise(resolve=>{finishHistory=()=>resolve(captured);});},sendMessage:(_id,text)=>({id:'send-before-read-ack',senderId:snapshot.user.id,text,createdAt:'2026-12-13T10:00:00Z',readAt:null}),markRead:(id,ids)=>{readCalls.push([...ids]);return {matchId:id,unread:0};}}});
 hold=true;const form=t.document.getElementById('chat-form');form.values={message:'Válasz'};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(typeof finishHistory,'function');t.runAnimationFrame();t.runAnimationFrame();await settle();assert.deepEqual(readCalls,[['read-during-post-send']]);assert.equal(t.ui.getMatches().find(row=>row.id===match.id).unread,0);finishHistory();await settle();const current=t.ui.getMatches().find(row=>row.id===match.id);assert.equal(current.unread,0);assert.ok(current.messages.find(message=>message.id==='read-during-post-send').readAt);assert.equal(t.document.getElementById('conversation-unread-'+match.id).hidden,true);t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(readCalls.length,1,'A stale GET cannot create a phantom unread badge or replay its read receipt');
});

test('leaving a conversation aborts its optional post-send history read and ignores its late response',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),rows=local.matches({activeOnly:true}),match=rows[0];let hold=false,finishHistory,signal;
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/'+match.id,captureAnimationFrames:true,apiOverrides:{getState:()=>snapshot,matches:options=>{if(!hold||options.messageMode!=='full')return structuredClone(rows);signal=options.signal;const captured=structuredClone(rows);captured[0].messages.push({id:'retired-thread-arrival',senderId:match.partner.id,text:'Csak a régi nézethez tartozik',createdAt:'2026-12-13T10:01:00Z',readAt:null});return new Promise(resolve=>{finishHistory=()=>resolve(captured);});},sendMessage:(_id,text)=>({id:'send-before-leaving',senderId:snapshot.user.id,text,createdAt:'2026-12-13T10:00:00Z',readAt:null})}});
 hold=true;const form=t.document.getElementById('chat-form');form.values={message:'Elküldve navigálás előtt'};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(typeof finishHistory,'function');await t.ui.changePage('settings');assert.equal(signal.aborted,true);finishHistory();await settle();assert.equal(t.document.getElementById('chat-form'),null);assert.equal(t.document.getElementById('chat-message-retired-thread-arrival'),null);assert.ok(t.document.getElementById('profile-form'));
});

test('a collage opens the clicked photo without replacing its card or rereading account data and recommendations',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),page=local.recommendations(),candidate={...page.items[0],images:['/assets/first-test.jpg','/assets/second-test.jpg']},calls=[];
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:()=>{calls.push('state');return snapshot;},recommendations:()=>{calls.push('feed');return {...page,items:[candidate]};},pendingFeedback:()=>{calls.push('feedback');return null;}}});
 calls.length=0;const card=t.document.getElementById('candidate'),header=t.document.getElementById('workspace-active-profile'),html=t.document.getElementById('app').innerHTML;assert.match(html,/property-photo-collage/);assert.match(html,/data-photo-index="1" data-photo-context="candidate"/);assert.doesNotMatch(html,/data-action="photo(?:-index)?"/);await t.click({action:'photo-gallery-open',photoIndex:'1',photoContext:'candidate'});assert.equal(t.photoGalleries.length,1);assert.equal(t.photoGalleries[0].index,1);assert.deepEqual([...t.photoGalleries[0].images],candidate.images);assert.equal(t.document.getElementById('candidate'),card);assert.equal(t.document.getElementById('workspace-active-profile'),header);assert.deepEqual(calls,[]);
});

test('complete settings and credit receipts update the existing account state without a second read',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),calls=[],entry={id:'credit-write-receipt',amount:20,kind:'other',description:'Pontosan elmentett feltöltés',createdAt:'2026-12-13T12:00:00Z'},notification={id:'credit-write-notification',kind:'credit_added',text:'20 kredit jóváírás',createdAt:entry.createdAt,readAt:null,target:{page:'credits'},amount:20};
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:()=>{calls.push('state');return snapshot;},updateProfile:data=>({id:snapshot.user.id,...data,unreadNotificationCount:0,newNotificationCount:0,profileActivity:[]}),buyDemoCredits:()=>({credits:44,entry,notification})}});
 const originalCounts=structuredClone(t.ui.getModelState().profileActivity);calls.length=0;let form=t.document.getElementById('profile-form');form.values={firstName:'Mentett',lastName:'Tulajdonos',email:'mentett@example.hu',phone:'+36301234567'};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(t.ui.getModelState().user.firstName,'Mentett');assert.deepEqual(t.ui.getModelState().profileActivity,originalCounts);assert.deepEqual(calls,[]);
 await t.click({page:'credits'});calls.length=0;await t.click({action:'buy',amount:'20'});await t.click({action:'confirm-test-credits',amount:'20'});await settle();assert.deepEqual(calls,[]);assert.equal(t.ui.getModelState().credits,44);assert.equal(t.ui.getModelState().ledger[0].id,entry.id);assert.match(t.document.getElementById('app').innerHTML,/Pontosan elmentett feltöltés/);
});

test('canonical saved profiles refresh account state around creation without rereading recommendations',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),calls=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#searches',apiOverrides:{getState:()=>{calls.push('state');return local.getState();},saveEntity:(...args)=>{calls.push('save');return local.saveEntity(...args);},recommendations:()=>{calls.push('feed');return local.recommendations();}}});
 calls.length=0;t.ui.openEditor('search');await chooseLocation(t,'city:Debrecen');await submitEntity(t,searchValues('Visszaigazolt keresés'));await settle();const saved=local.getState().searches.find(item=>item.title==='Visszaigazolt keresés');assert.ok(saved);assert.ok(t.ui.getModelState().searches.some(item=>item.id===saved.id));assert.deepEqual(calls,['state','save','state'],'Creation verifies its owner before posting, then loads the saved profile list without matching reads');assert.match(t.document.getElementById('modal-root').innerHTML,/Elkészült a keresésed/);assert.equal(t.ui.getModelState().active.id,'own-s1');
});

test('incoming and public decisions reuse confirmed receipts instead of reloading the workspace',async context=>{
 for(const surface of ['incoming','public'])await context.test(surface,async()=>{
  const t=await setup(),calls=[];let item;
  if(surface==='incoming'){await t.ui.changePage('incoming');item=t.model.incomingLikes().items[0];assert.ok(item);}else{item=t.ui.getRecommendations()[0];t.ui.openDetails();await settle();assert.ok(t.document.getElementById('public-listing'));}
  for(const name of ['getState','recommendations','pendingFeedback','matches']){const original=t.model[name];t.model[name]=(...args)=>{calls.push(name);return original.apply(t.model,args);};}
  if(surface==='incoming')await t.click({action:'incoming-pass',kind:item.kind,id:item.id});else await t.click({action:'public-listing-decision',liked:'false'});await settle();assert.deepEqual(calls,[],'A known successful pass needs only its modifying request');if(surface==='public')assert.equal(t.ctx.location.hash,'#discover');
 });
});

test('property statistics refresh and package receipts read only the selected property when needed',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),property=local.getState().properties[0];local.activate('property',property.id);const snapshot=local.getState(),calls=[],data={propertyId:property.id,stats:{uniqueViewers:4,buyerLikes:1,sellerLikes:1,matchedViewers:0,matchRate:0},feedback:{total:0,items:[],reasonCounts:[],offset:0,limit:50,hasMore:false},activePackage:null,packages:[]};
 const pkg={id:'package-inline-receipt',size:10,receivedCount:0,remaining:10,status:'active',enabled:true,createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+14*86400000).toISOString()};
 const t=await setup({hosted:true,authenticated:true,hash:'#insights',apiOverrides:{getState:()=>{calls.push('state');return snapshot;},getPropertyInsights:id=>{calls.push('insights:'+id);return structuredClone(data);},buyFeedbackPackage:()=>{calls.push('buy');return {credits:14,charged:10,package:pkg};}}});
 calls.length=0;await t.click({action:'insights-refresh'});assert.deepEqual(calls,['insights:'+property.id]);calls.length=0;t.ui.openFeedbackPurchase(property.id,10);const request=t.document.getElementById('modal-root').innerHTML.match(/data-request="([^"]+)"/)[1];await t.click({action:'feedback-buy',id:property.id,size:'10',request});await settle();assert.deepEqual(calls,['buy']);assert.equal(t.ui.getModelState().credits,14);assert.match(t.document.getElementById('app').innerHTML,/0 \/ 10 beérkezett/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/data-action="feedback-packages"/);
});

test('property statistics label closed feedback packages without changing their expired lifecycle state',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),property=local.getState().properties[0];local.activate('property',property.id);const snapshot=local.getState(),createdAt='2026-10-01T10:00:00Z',expiresAt='2026-10-15T10:00:00Z';
 const packages=[{id:'closed-package',size:10,receivedCount:4,remaining:6,status:'expired',createdAt,expiresAt,refundedAt:expiresAt,refundedCredits:6},{id:'completed-package',size:10,receivedCount:10,remaining:0,status:'completed',createdAt,expiresAt}];
 const data={propertyId:property.id,stats:{uniqueViewers:4,buyerLikes:1,sellerLikes:1,matchedViewers:0,matchRate:0},feedback:{total:0,items:[],reasonCounts:[],offset:0,limit:50,hasMore:false},activePackage:null,packages};
 const t=await setup({hosted:true,authenticated:true,hash:'#insights',apiOverrides:{getState:()=>snapshot,getPropertyInsights:()=>structuredClone(data)}}),html=t.document.getElementById('app').innerHTML;
 assert.match(html,/10 visszajelzés · Lezárult/);assert.match(html,/10 visszajelzés · Teljesült/);assert.doesNotMatch(html,/Lejárt/);assert.match(html,/6 kredit visszatérítve/);assert.match(html,/data-action="feedback-packages"/,'A closed package does not become an active one');assert.equal(data.packages[0].status,'expired');
});

test('statistics show only the active search and its real viewer and interest counts without feedback or a selector',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),search=snapshot.searches.find(row=>row.id===snapshot.active.id),calls=[];
 const data={searchRequestId:search.id,stats:{uniqueViewers:40,sellerLikes:9,buyerLikes:6,matchedViewers:7,matchRate:17.5}};
 const t=await setup({hosted:true,authenticated:true,hash:'#insights',apiOverrides:{getState:()=>local.getState(),getSearchInsights:id=>{calls.push(['search',id]);return structuredClone(data);},getPropertyInsights:()=>{throw new Error('An active search cannot read property statistics');}}});
 let html=t.document.getElementById('app').innerHTML;assert.deepEqual(calls,[['search',search.id]]);assert.ok(html.includes(`data-search-id="${search.id}"`));for(const text of ['Látták','Kedvelték','Kedvelt ingatlanok','Párosítási arány','17,5','Egy eladó egyszer számít.'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/id="insights-property"|insights-filter|feedback-package-panel|feedback-results|feedback-packages|Beérkezett visszajelzések/);assert.equal((html.match(/class="panel insight-stat"/g)||[]).length,4);
 calls.length=0;await t.click({action:'insights-refresh'});assert.deepEqual(calls,[['search',search.id]],'Refreshing reads only this active search');assert.equal(t.ui.getModelState().active.id,search.id);
});

test('statistics distinguish an unmeasured match rate from a measured zero percent',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),search=snapshot.searches.find(row=>row.id===snapshot.active.id);
 let views=0;const t=await setup({hosted:true,authenticated:true,hash:'#insights',apiOverrides:{getState:()=>snapshot,getSearchInsights:()=>({searchRequestId:search.id,stats:{uniqueViewers:views,sellerLikes:0,buyerLikes:0,matchedViewers:0,matchRate:0}})}});
 let html=t.document.getElementById('app').innerHTML;assert.match(html,/Még nincs mért megtekintés/);assert.match(html,/Párosítási arány<\/p><strong>–<\/strong>/);
 views=5;await t.click({action:'insights-refresh'});html=t.document.getElementById('app').innerHTML;assert.doesNotMatch(html,/Még nincs mért megtekintés/);assert.match(html,/Párosítási arány<\/p><strong>0<small>%/);
});

test('statistics refreshes cannot replace a newer page, profile or authenticated session',async context=>{
 for(const fence of ['page','profile','session'])await context.test(fence,async()=>{
  const local=createModel({getItem:()=>null,setItem(){}}),initial=local.getState().active,second=local.getState().searches.find(row=>row.id!==initial.id);let held=false,resolveOld,oldSignal;
  const payload=(id,views)=>({searchRequestId:id,stats:{uniqueViewers:views,sellerLikes:1,buyerLikes:2,matchedViewers:0,matchRate:0}});
  const t=await setup({hosted:true,authenticated:true,hash:'#insights',regionStorage:{'otthonra.api':'statistics-session-a'},apiOverrides:{getState:()=>local.getState(),activate:(kind,id)=>local.activate(kind,id),getSearchInsights:(id,options={})=>held&&id===initial.id?new Promise(resolve=>{resolveOld=resolve;oldSignal=options.signal;}):payload(id,id===second.id?7:4)}});
  held=true;const refresh=t.click({action:'insights-refresh'});await settle();assert.ok(resolveOld);
  if(fence==='page')await t.click({page:'settings'});
  else if(fence==='profile')await t.click({action:'activate-one',kind:'search',id:second.id,activationPage:'insights'});
  else t.regionStorage.set('otthonra.api','statistics-session-b');
  const route=t.ctx.location.hash,html=t.document.getElementById('app').innerHTML;resolveOld(payload(initial.id,9999));await refresh;await settle();assert.equal(t.ctx.location.hash,route);assert.equal(t.document.getElementById('app').innerHTML,html,'An obsolete receipt cannot redraw the current view');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/9[\s\u00a0]999/);
  if(fence==='profile'){assert.equal(t.ui.getModelState().active.id,second.id);assert.ok(html.includes(`data-search-id="${second.id}"`));}if(oldSignal&&fence!=='session')assert.equal(oldSignal.aborted,true);
 });
});

test('deleting an inactive owned profile updates its list without discarding the active recommendations',async()=>{
 const t=await setup(),inactive=t.ui.getModelState().searches.find(item=>item.id!==t.ui.getModelState().active.id),calls=[];assert.ok(inactive);await t.ui.changePage('searches');const before=t.ui.getRecommendations().map(item=>item.id);for(const name of ['getState','recommendations']){const original=t.model[name];t.model[name]=(...args)=>{calls.push(name);return original.apply(t.model,args);};}
 await t.click({action:'delete',kind:'search',id:inactive.id});await t.click({action:'confirm-delete',kind:'search',id:inactive.id});await settle();assert.deepEqual(calls,[]);assert.equal(t.ui.getModelState().searches.some(item=>item.id===inactive.id),false);assert.equal(t.ui.getModelState().active.id,'own-s1');assert.deepEqual(t.ui.getRecommendations().map(item=>item.id),before);
});

test('a held settings acknowledgement reconciles newer user data with only the account summary',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),calls=[];let current=structuredClone(snapshot),finish;
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:()=>{calls.push('state');return current;},getProfileSummary:()=>{calls.push('summary');return {user:current.user};},updateProfile:data=>new Promise(resolve=>{finish=()=>resolve({...snapshot.user,...data});})}});
 const form=t.document.getElementById('profile-form');form.values={firstName:'Korábban mentett',lastName:'Tulajdonos',email:'korabbi@example.hu',phone:'+36301234567'};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();current={...snapshot,user:{...snapshot.user,firstName:'Újabb',lastName:'Szerver',name:'Szerver Újabb',email:'ujabb@example.hu',phone:'+36301112222'}};await t.ui.render({preserve:true});calls.length=0;finish();await settle();assert.deepEqual(calls,['summary']);assert.equal(t.ui.getModelState().user.firstName,'Újabb');assert.equal(t.ui.getModelState().user.email,'ujabb@example.hu');
});

test('a refreshed conversation paints new history while preserving its composer, draft and focus',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),rows=local.matches({activeOnly:true}),match=rows[0],calls=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/'+match.id,captureAnimationFrames:true,apiOverrides:{getState:()=>snapshot,matches:()=>structuredClone(rows),markRead:(id,ids)=>{calls.push([...ids]);return {matchId:id,unread:0};}}}),form=t.document.getElementById('chat-form'),input=t.document.getElementById('chat-message-input');input.value='Nem elvesző piszkozat';inputEvent(t,input);input.focus();
 rows[0].messages.push({id:'fresh-arrival',senderId:match.partner.id,text:'Friss válasz',createdAt:'2026-12-12T18:00:00Z',readAt:null});rows[0].unread=2;await t.ui.render({preserve:true});assert.equal(t.document.getElementById('chat-form'),form);assert.equal(t.document.getElementById('chat-message-input'),input);assert.equal(input.value,'Nem elvesző piszkozat');assert.equal(t.document.activeElement,input);assert.ok(t.document.getElementById('chat-message-fresh-arrival'));assert.equal(calls.length,0);t.runAnimationFrame();t.runAnimationFrame();await settle();assert.ok(calls.flat().includes('fresh-arrival'));
});

test('retired composer callbacks cannot send to another conversation, profile or session',async context=>{
 for(const retirement of ['conversation','list','profile','session'])await context.test(retirement,async()=>{
  const t=await setup(),calls=[];await t.click({action:'open-chat',id:'m1'});const old=t.document.getElementById('chat-form');old.values={message:'Régi szerkesztő'};t.model.sendMessage=(id,text)=>calls.push({id,text});
  if(retirement==='conversation')await t.click({action:'open-chat',id:'m2'});else if(retirement==='list')await t.click({action:'messages-back'});else if(retirement==='profile')await t.click({action:'activate-one',kind:'property',id:'own-p1',activationPage:'messages'});else t.regionStorage.set('otthonra.api','replacement-session');
  await old.handlers.submit({preventDefault(){},currentTarget:old});await settle();assert.deepEqual(calls,[]);
 });
});

test('a delayed new-message match read cannot replace a newer dialog',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),pending=[];const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:()=>local.getState(),matches:()=>new Promise(resolve=>pending.push(resolve))}});
 const navigation=t.ui.changePage('messages');await settle();const opening=t.click({action:'new-message'});await settle();t.ui.openModal('<h2>Folyamatban lévő szerkesztés</h2>');const modal=t.document.currentModal;
 for(const resolve of pending)resolve(local.matches({activeOnly:true}));await navigation;await opening;await settle();assert.equal(t.document.currentModal,modal);assert.match(t.document.getElementById('modal-root').innerHTML,/Folyamatban lévő szerkesztés/);assert.equal(t.document.getElementById('new-message-search'),null);
});

test('conversation reads wait for the profile-switch overlay to disappear before starting painted receipts',async()=>{
 const raw=accountFixture(raw=>{raw.active={kind:'search',id:'own-s2'};}),t=await setup({initialRaw:raw,hash:'#messages',captureAnimationFrames:true,captureTimers:true}),calls=[],markRead=t.model.markRead;
 t.model.markRead=(id,ids,options)=>{calls.push([...ids]);return markRead(id,ids,options);};
 await t.click({action:'activate-one',kind:'search',id:'own-s1',activationPage:'messages'});await t.ui.openConversation('m1');assert.equal(t.document.getElementById('active-profile-progress').hidden,false);assert.ok(t.document.getElementById('chat-message-seed-message'));
 t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(calls.length,0,'A full-screen profile switch hides the newly mounted history');
 const dismissal=t.timers.find(timer=>timer.delay===2200);assert.ok(dismissal);dismissal.callback();assert.equal(t.document.getElementById('active-profile-progress').hidden,true);t.runAnimationFrame();await settle();assert.equal(calls.length,0);t.runAnimationFrame();await settle();assert.deepEqual(calls,[['seed-message']]);
});

test('a conversation listing link returns to the exact nested chat route with ordinary browser history',async()=>{
 const t=await setup();await t.click({page:'messages'});await t.click({action:'open-chat',id:'m1'});const route=t.ctx.location.hash;
 await t.click({action:'matched-details',id:'m1'});await settle();assert.ok(t.document.getElementById('public-listing'));assert.equal(t.ctx.history.state.otthonraListingNavigation.from,'/'+route);assert.equal(t.ctx.history.state.otthonraListingNavigation.page,'messages');
 await t.click({action:'public-listing-back'});await settle();assert.equal(t.ctx.location.hash,route);assert.equal(t.document.getElementById('chat-messages').dataset.matchId,'m1');t.ctx.history.back();await settle();assert.equal(t.ctx.location.hash,'#messages');assert.equal(t.document.getElementById('chat-form'),null);
});

test('notification and public entry refresh a newly authorized exact conversation absent from the cached inbox',async context=>{
 for(const entry of ['notification','public'])await context.test(entry,async()=>{
  const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),match=local.matches({activeOnly:true}).find(row=>row.id==='m2'),notice=activityNotice('new-match-'+entry,'message_received',{page:'messages',entityKind:snapshot.active.kind,entityId:snapshot.active.id,matchId:match.id}),requests=[];let available=false,reads=0;
  const t=await setup({hosted:true,authenticated:true,hash:'#messages',captureAnimationFrames:true,apiOverrides:{getState:()=>local.getState(),matches:options=>{assert.equal(options.activeOnly,true);requests.push(available);return local.matches(options).filter(row=>available||row.id!==match.id);},getListingContext:(kind,key)=>local.getListingContext(kind,key),getListingConnection:(kind,key)=>local.getListingConnection(kind,key),notifications:()=>({items:[notice],total:1,unreadCount:1,newCount:1,offset:0,limit:50,hasMore:false}),getNotificationContext:()=>({notification:notice,available:true,target:notice.target,canActivate:true}),markNotificationRead:()=>({...notice,readAt:'2026-12-12T12:00:00Z',unreadCount:0}),activate:(kind,id)=>local.activate(kind,id),markRead:()=>{reads++;throw new Error('Empty conversations have no received history');}}});
  assert.deepEqual(requests,[false]);assert.equal(t.document.getElementById('chat-form'),null);
  if(entry==='notification'){available=true;await t.click({action:'notifications-popup'});await t.click({action:'notification-open',id:notice.id});}
  else{t.ctx.location.hash='#listing/property/'+match.property.publicListingKey;await t.windowEvents.hashchange();await settle();assert.ok(t.document.getElementById('public-listing'));available=true;await t.click({action:'public-listing-open-chat',id:match.id});}
  await settle();assert.equal(t.ctx.location.hash,'#messages/chat/'+match.id);assert.equal(t.document.getElementById('chat-messages').dataset.matchId,match.id);assert.ok(t.document.getElementById('chat-form'));assert.ok(requests.includes(true),'Exact entry refreshes the existing scoped endpoint');assert.deepEqual(local.getState().active,snapshot.active);assert.equal(local.getState().credits,snapshot.credits);t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(reads,0);
  await t.ui.openMessagesList();await t.ui.openConversation('foreign-or-stale-match');assert.equal(t.document.getElementById('chat-form'),null);assert.equal(t.document.getElementById('chat-messages'),null);t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(reads,0,'An unavailable exact route cannot mount or acknowledge foreign history');assert.deepEqual(local.getState().active,snapshot.active);
 });
});

test('card resets drag transform when a horizontal gesture becomes vertical',async()=>{const t=await setup(),card=t.document.getElementById('candidate');const target={closest:s=>s==='#candidate'?card:null};t.document.handlers.pointerdown({target,clientX:0,clientY:0,pointerId:1});t.document.handlers.pointermove({clientX:40,clientY:0,pointerId:1});assert.notEqual(card.style.transform,'');t.document.handlers.pointermove({clientX:40,clientY:100,pointerId:1});assert.equal(card.style.transform,'');assert.equal(card.style.opacity,'');});


test('location picker selects multiple canonical towns, removes chips and accepts keyboard district selection',async()=>{const t=await setup();t.ui.openEditor('search');for(const name of ['Debrecen','Hajdúszoboszló','Hajdúsámson'])await chooseLocation(t,`city:${name}`);let chips=t.document.getElementById('location-chips');assert.match(chips.innerHTML,/Hajdúszoboszló/);const target={dataset:{removeLocation:'city:Debrecen'},closest:()=>target};chips.handlers.click({target});assert.doesNotMatch(chips.innerHTML,/Debrecen/);const input=t.document.getElementById('location-input');input.value='Budapest V. kerület';input.handlers.input();await settle();key(input,'ArrowDown');assert.equal(input.getAttribute('aria-activedescendant'),'location-option-0');key(input,'Enter');assert.match(chips.innerHTML,/Budapest V\. kerület/);assert.equal(input.value,'');assert.equal(input.getAttribute('aria-expanded'),'false');await submitEntity(t,{title:'Több helyen keresünk',type:'Lakás',minPrice:'',maxPrice:'100',minArea:'40',maxArea:'',minRooms:'2',maxRooms:'',moveIn:'Rugalmas'});await settle();const saved=t.model.getState().searches.find(x=>x.title==='Több helyen keresünk');assert.ok(saved);assert.deepEqual([...saved.locationIds],['city:Hajdúszoboszló','city:Hajdúsámson','district:Budapest:5']);for(const name of ['minPrice','maxArea','maxRooms'])assert.equal(saved[name],null);await t.click({page:'searches'});const html=t.document.getElementById('app').innerHTML;assert.match(html,/legalább 40 m²/);assert.match(html,/legfeljebb 100 M Ft/);assert.doesNotMatch(html,/NaN/);});
test('unselected typed location cannot save and Escape closes only autocomplete options',async()=>{const t=await setup();t.ui.openEditor('search');const input=t.document.getElementById('location-input');input.value='Debrceeen';input.handlers.input();assert.equal(key(input,'Escape').defaultPrevented,true);assert.equal(t.document.getElementById('location-options').hidden,true);assert.match(t.document.getElementById('app').innerHTML,/entity-form/);await submitEntity(t,{title:'Elírt hely',type:'Lakás',maxPrice:'100',minArea:'40',minRooms:'2'});await settle();assert.equal(t.model.getState().searches.some(x=>x.title==='Elírt hely'),false);assert.equal(input.validationMessage,'Adj meg legalább egy helyszínt.');await chooseLocation(t,'city:Debrecen');assert.equal(input.validationMessage,'');});
test('property uses a single canonical location and house lot size toggles without replacing other fields',async()=>{const t=await setup();t.ui.openEditor('property');await chooseLocation(t,'city:Solymár');await chooseLocation(t,'city:Pilisvörösvár');const chips=t.document.getElementById('location-chips');assert.doesNotMatch(chips.innerHTML,/Solymár/);assert.match(chips.innerHTML,/Pilisvörösvár/);const title=t.document.getElementById('f-title');title.value='Családi ház';const type=t.document.getElementById('f-type'),lot=t.document.getElementById('f-lotArea'),wrapper=t.document.getElementById('lot-area-field');type.value='Ház';type.handlers.change({currentTarget:type});assert.equal(lot.disabled,false);assert.doesNotMatch(wrapper.className,/hidden/);assert.equal(title.value,'Családi ház');await submitEntity(t,{street:testStreetName(t),houseNumber:'12/A',title:'Családi ház',type:'Ház',price:'95',area:'120',wholeRooms:'4',halfRooms:'0',floor:'0',buildingFloors:'3',lotArea:'650',images:'',condition:'Jó állapotú',building:'Tégla'});await settle();const saved=t.model.getState().properties.find(x=>x.title==='Családi ház');assert.ok(saved);assert.equal(saved.locationId,'city:Pilisvörösvár');assert.equal(saved.lotArea,650);await t.click({page:'properties'});assert.match(t.document.getElementById('app').innerHTML,/650 m² telek/);t.ui.openEditor('property',saved.id);const type2=t.document.getElementById('f-type');type2.value='Lakás';type2.handlers.change({currentTarget:type2});assert.equal(t.document.getElementById('f-lotArea').disabled,true);await submitEntity(t,{street:testStreetName(t),houseNumber:'12/A',title:'Családi ház',type:'Lakás',price:'95',area:'120',wholeRooms:'4',halfRooms:'0',floor:'0',buildingFloors:'3',lotArea:'650',images:'',condition:'Jó állapotú',building:'Tégla'});await settle();assert.equal(t.model.getState().properties.find(x=>x.id===saved.id).lotArea,null);});

test('creating a search confirms the saved title and offers discovery without changing the active profile',async()=>{
 const t=await setup(),before=t.model.getState().active;
 const saved=await createSearch(t,'Kert <és> fény & nyugalom');
 assert.ok(saved);
 assert.deepEqual(t.model.getState().active,before);
 const dialog=t.document.getElementById('modal-root').innerHTML;
 assert.match(dialog,/Kert &lt;és&gt; fény &amp; nyugalom/);
 assert.doesNotMatch(dialog,/Kert <és>/);
 assert.match(dialog,/Ingatlanok felfedezése/);
 assert.match(dialog,/data-action="discover-search"/);
 assert.ok(dialog.includes(`data-id="${saved.id}"`));
 assert.match(dialog,/Később/);
});

test('dismissing a saved search confirmation keeps the search and the previous active profile',async()=>{
 const t=await setup(),before=t.model.getState().active;
 const saved=await createSearch(t);
 await t.click({action:'close'});
 assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 assert.ok(t.model.getState().searches.some(item=>item.id===saved.id));
 assert.deepEqual(t.model.getState().active,before);
});

test('discovering a newly saved search waits for activation then opens its recommended properties',async()=>{
 const t=await setup();
 await t.click({action:'tab',tab:'liked'});
 await t.click({page:'searches'});
 const saved=await createSearch(t),before=t.model.getState().active;
 let release;
 const activation=new Promise(resolve=>{release=resolve;});
 const calls=[],activate=t.model.activate;
 t.model.activate=async(kind,id)=>{calls.push({kind,id});await activation;return activate(kind,id);};
 const clicked=t.click({action:'discover-search',id:saved.id});
 await settle();
 assert.deepEqual(calls,[{kind:'search',id:saved.id}]);
 assert.deepEqual(t.model.getState().active,before);
 assert.equal(t.ctx.location.hash,'#searches','navigation must wait for the API activation');
 assert.match(t.document.getElementById('modal-root').innerHTML,/Ingatlanok felfedezése/);
 release();
 await clicked;
 assert.deepEqual(t.model.getState().active,{kind:'search',id:saved.id});
 assert.equal(t.ctx.location.hash,'#discover');
 assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 const html=t.document.getElementById('app').innerHTML;
 assert.doesNotMatch(html,/data-action="tab" data-tab="(?:recommended|liked)"/,'Discovery keeps only recommendations without redundant tabs');
 assert.match(html,/Új keresés/);
 assert.match(html,/class="(?:[^" ]+ )*property-card(?: [^" ]+)*"/);
 assert.ok(html.includes(t.model.feed()[0].title));
});

test('a failed activation leaves the saved-search discovery action available to retry',async()=>{
 const t=await setup(),before=t.model.getState().active;
 const saved=await createSearch(t);
 t.model.activate=async()=>{throw new Error('Az aktiválás nem sikerült.');};
 await t.click({action:'discover-search',id:saved.id});
 assert.deepEqual(t.model.getState().active,before);
 const dialog=t.document.getElementById('modal-root').innerHTML;
 assert.match(dialog,/Ingatlanok felfedezése/);
 assert.ok(dialog.includes(`data-id="${saved.id}"`));
 assert.match(t.document.getElementById('toast').textContent,/Az aktiválás nem sikerült/);
});

test('editing an existing search confirms the update without offering a new-search discovery dialog',async()=>{
 const t=await setup({hash:'#discover'}),before=t.model.getState();
 t.ui.openEditor('search','own-s1');
 await submitEntity(t,searchValues('Átgondolt keresés'));
 await settle();
 assert.equal(t.model.getState().searches.length,before.searches.length);
 assert.equal(t.model.getState().searches.find(item=>item.id==='own-s1').title,'Átgondolt keresés');
 assert.deepEqual(t.model.getState().active,before.active);
 assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 assert.equal(t.ctx.location.hash,'#discover');assert.equal(t.document.getElementById('entity-form'),null);
 assert.match(t.document.getElementById('toast').textContent,/módosításokat elmentettük/);
});

test('a failed new search save preserves its frozen data and reports a retryable failure',async()=>{
 const t=await setup(),count=t.model.getState().searches.length;
 t.ui.openEditor('search');
 await chooseLocation(t,'city:Debrecen');
 const form=t.document.getElementById('entity-form');
 t.model.saveEntity=async()=>{throw new Error('A mentés most nem érhető el.');};
 await submitEntity(t,searchValues('Ezt még nem mentettük el'));
 await settle();
 assert.equal(t.model.getState().searches.length,count);
 assert.equal(t.document.getElementById('entity-form'),null);
 assert.equal(form.values.title,'Ezt még nem mentettük el');
 const draft=storedOnboarding(t);assert.equal(draft.phase,'saving');assert.equal(draft.completedData.title,'Ezt még nem mentettük el');assert.deepEqual([...draft.completedData.locationIds],['city:Debrecen']);
 assert.doesNotMatch(t.document.getElementById('modal-root').innerHTML,/data-action="discover-search"/);
 assert.match(t.document.getElementById('app').innerHTML,/A mentés most nem érhető el/);assert.ok(t.document.getElementById('onboarding-save-error'));assert.match(t.document.getElementById('app').innerHTML,/data-action="onboarding-save-retry"/);
});

test('clicking outside location suggestions dismisses them without changing the typed query or selected towns',async()=>{
 const t=await setup();
 t.ui.openEditor('search');
 await chooseLocation(t,'city:Debrecen');
 const input=t.document.getElementById('location-input'),list=t.document.getElementById('location-options');
 input.value='Pilis';input.handlers.input();
 assert.equal(list.hidden,false);
 assert.equal(input.value,'Pilis');
 t.document.handlers.pointerdown({target:input,clientX:0,clientY:0,pointerId:1});
 assert.equal(list.hidden,false,'pressing the input must not dismiss its own suggestions');
 t.document.handlers.pointerdown({target:t.document.getElementById('f-title'),clientX:0,clientY:0,pointerId:1});
 assert.equal(list.hidden,true);
 assert.equal(input.getAttribute('aria-expanded'),'false');
 assert.equal(input.value,'Pilis');
 assert.match(t.document.getElementById('location-chips').innerHTML,/Debrecen/);
 input.handlers.focus();
 assert.equal(list.hidden,false);
 await chooseLocation(t,'city:Pilisvörösvár');
 assert.match(t.document.getElementById('location-chips').innerHTML,/Debrecen/);
 assert.match(t.document.getElementById('location-chips').innerHTML,/Pilisvörösvár/);
});

test('autocomplete aborts superseded, dismissed and disposed queries while preserving debounce and stale-result guards',async()=>{
 const calls=[],t=await setup({captureTimers:true,findPublicLocations:(query,limit,{kind,signal})=>new Promise(resolve=>calls.push({query,limit,kind,signal,resolve}))});
 t.ui.openEditor('search');const input=t.document.getElementById('location-input'),list=t.document.getElementById('location-options');
 const query=value=>{input.value=value;input.handlers.input();return t.timers.findLast(timer=>timer.delay===200);};
 const retiredTimer=query('De'),firstTimer=query('Deb');await retiredTimer.callback();assert.equal(calls.length,0,'A superseded debounce never starts HTTP work');
 const first=firstTimer.callback();assert.equal(calls.length,1);assert.equal(calls[0].query,'Deb');assert.equal(calls[0].limit,12);assert.equal(calls[0].kind,'search');assert.ok(calls[0].signal instanceof AbortSignal);
 const secondTimer=query('Sze');assert.equal(calls[0].signal.aborted,true,'Typing a replacement cancels the previous active lookup');
 const second=secondTimer.callback();assert.equal(calls.length,2);assert.equal(calls[1].signal.aborted,false);
 calls[1].resolve([getLocation('city:Szeged')]);await second;assert.match(list.innerHTML,/city:Szeged/);
 calls[0].resolve([getLocation('city:Debrecen')]);await first;assert.match(list.innerHTML,/city:Szeged/);assert.doesNotMatch(list.innerHTML,/city:Debrecen/,'A provider ignoring abort cannot replace current results');
 const thirdTimer=query('Péc'),third=thirdTimer.callback();assert.equal(calls.length,3);
 t.document.handlers.pointerdown({target:t.document.getElementById('f-title'),clientX:0,clientY:0,pointerId:1});
 assert.equal(calls[2].signal.aborted,true);assert.equal(input.value,'Péc');assert.equal(list.hidden,true);
 calls[2].resolve([getLocation('city:Pécs')]);await third;assert.equal(list.hidden,true,'A closed picker never reopens from an old response');
 input.handlers.focus();const fourth=t.timers.findLast(timer=>timer.delay===200).callback();assert.equal(calls.length,4);
 await t.click({action:'editor-cancel'});assert.equal(calls[3].signal.aborted,true,'Leaving the editor cancels its pending autocomplete');
 calls[3].resolve([getLocation('city:Pécs')]);await fourth;assert.equal(t.document.getElementById('entity-form'),null);
});

test('moving focus outside a property picker dismisses suggestions and preserves unselected text',async()=>{
 const t=await setup();
 t.ui.openEditor('property');
 const input=t.document.getElementById('location-input'),list=t.document.getElementById('location-options');
 input.value='Solym';input.handlers.input();
 assert.equal(list.hidden,false);
 t.document.handlers.focusin({target:t.document.getElementById('f-title')});
 assert.equal(list.hidden,true);
 assert.equal(input.value,'Solym');
 assert.equal(t.document.getElementById('location-chips').innerHTML,'');
 input.handlers.focus();
 assert.equal(list.hidden,false);
 await chooseLocation(t,'city:Solymár');
 assert.match(t.document.getElementById('location-chips').innerHTML,/Solymár/);
});

test('closing or replacing the editor removes its picker and responsive navigation resources',async()=>{
 const viewportListeners=new Map(),observers=new Set(),viewport={width:390,height:844,offsetLeft:0,offsetTop:0,addEventListener(type,listener){const listeners=viewportListeners.get(type)||[];listeners.push(listener);viewportListeners.set(type,listeners);},removeEventListener(type,listener){viewportListeners.set(type,(viewportListeners.get(type)||[]).filter(item=>item!==listener));}};
 class Observer{constructor(callback){this.callback=callback;}observe(){observers.add(this);}disconnect(){observers.delete(this);}}
 const t=await setup({mobile:true,innerWidth:390,innerHeight:844,visualViewport:viewport,ResizeObserver:Observer,onDocument:document=>{
  const lookup=document.getElementById.bind(document);document.getElementById=id=>{const node=lookup(id);if(node&&['entity-form','editor-navigation'].includes(id)){if(!node.style.setProperty){node.style.setProperty=function(name,value){this[name]=String(value);};node.style.removeProperty=function(name){delete this[name];};}if(id==='editor-navigation')node.getBoundingClientRect=()=>({height:48});}return node;};
 }}),before=Object.fromEntries(['pointerdown','focusin','keydown','visibilitychange'].map(type=>[type,t.document.listenerCount(type)])),resizeBefore=t.windowListenerCount('resize');
 t.ui.openEditor('search');
 const mounted=Object.fromEntries(Object.keys(before).map(type=>[type,t.document.listenerCount(type)]));
 for(const type of ['pointerdown','focusin'])assert.ok(mounted[type]>before[type],`${type} dismissal is mounted for the editor`);
 assert.ok(t.windowListenerCount('resize')>resizeBefore,'The mounted responsive menu observes viewport changes');const searchObservers=observers.size;assert.ok(searchObservers>=1);for(const type of ['resize','scroll'])assert.equal(viewportListeners.get(type)?.length,1);
 const previousForm=t.document.getElementById('entity-form');assert.ok(previousForm.style['--editor-nav-clearance'],'Mobile content reserves space for the fixed navigation');
 t.ui.openEditor('property');
 for(const [type,count] of Object.entries(mounted))assert.equal(t.document.listenerCount(type),count,`${type} listeners do not accumulate when replacing the editor`);
 assert.equal(previousForm.style['--editor-nav-clearance'],undefined,'Replacing a form removes its stale navigation clearance');assert.equal(observers.size,1);for(const type of ['resize','scroll'])assert.equal(viewportListeners.get(type)?.length,1);
 const form=t.document.getElementById('entity-form');await t.click({action:'editor-cancel'});
 for(const [type,count] of Object.entries(before))assert.equal(t.document.listenerCount(type),count,`${type} listeners are removed when the editor closes`);
 assert.equal(t.windowListenerCount('resize'),resizeBefore);assert.equal(observers.size,0);for(const type of ['resize','scroll'])assert.equal(viewportListeners.get(type)?.length,0);assert.equal(form.style['--editor-nav-clearance'],undefined);
});

function submitHostedAuth(t,values){
 const form=t.document.getElementById('hosted-auth-form');
 assert.ok(form,'a hosted authentication form must be available');
 form.values=values;
 return form.handlers.submit({preventDefault(){},currentTarget:form});
}
const hostedCredentials={email:'anna@test.example',password:'HostedTestPassword2026!'};
const apiError=(message,status)=>Object.assign(new Error(message),{status});

test('hosted visitors can open labelled login without a demo workspace or API address selector',async()=>{
 const t=await setup({hosted:true});
 const html=t.document.getElementById('app').innerHTML;
 assert.match(html,/Tesztkörnyezet/);
 assert.match(html,/Jelentkezz be a lakáspiac.com-ra/);
 assert.ok(t.document.getElementById('hosted-auth-form'));
 assert.ok(t.document.getElementById('f-email'));
 assert.ok(t.document.getElementById('f-password'));
 assert.doesNotMatch(html,/name="baseUrl"|api-form|Demó munkatér|Vissza a demóhoz|A következő fejezeted/);
 assert.equal(t.getSelectedModel(),null);
});

test('hosted login uses the current origin and waits for authentication before opening the API workspace',async()=>{
 let release;
 const login=new Promise(resolve=>{release=resolve;});
 const t=await setup({hosted:true,connectApi:()=>login});
 const submitted=submitHostedAuth(t,hostedCredentials);
 await settle();
 assert.equal(t.connected.length,1);
 assert.deepEqual(t.connected[0].slice(0,3),['https://test.example',hostedCredentials.email,hostedCredentials.password]);
 assert.equal(t.getSelectedModel(),null);
 assert.ok(t.document.getElementById('hosted-auth-form'),'the login page must remain while the API is pending');
 release();await submitted;await settle();
 assert.equal(t.getSelectedModel(),t.model);
 const html=t.document.getElementById('app').innerHTML;
 assert.match(html,/Tesztkörnyezet/);
 assert.match(html,/workspace-active-profile/);
 assert.doesNotMatch(html,/Demó munkatér|Vissza a demóhoz/);
});

test('hosted registration accepts a given name without a family name and validates phones before the API',async()=>{
 const t=await setup({hosted:true});
 await t.click({action:'auth-mode',mode:'register'});
 const html=t.document.getElementById('app').innerHTML;
 assert.match(html,/Hozd létre a fiókodat/);
 assert.ok(t.document.getElementById('f-name'));
 assert.ok(t.document.getElementById('f-phone'));
 assert.doesNotMatch(html,/name="baseUrl"/);
 await submitHostedAuth(t,{...hostedCredentials,firstName:'',lastName:'Titkos Vezetéknév',phone:'+36 30 123 4567'});await settle();
 assert.equal(t.connected.length,0);assert.match(t.document.getElementById('auth-error').textContent,/keresztnév/iu);
 await submitHostedAuth(t,{...hostedCredentials,firstName:'Anna',lastName:'',phone:'+44 7700 900123'});await settle();
 assert.equal(t.connected.length,0);assert.match(t.document.getElementById('auth-error').textContent,/magyar.*telefonszám/iu);
 await submitHostedAuth(t,{...hostedCredentials,firstName:'Anna',lastName:'',phone:'06 30 123 4567'});await settle();
 assert.equal(t.connected.length,1);
 assert.equal(t.connected[0][0],'https://test.example');
 assert.deepEqual(JSON.parse(JSON.stringify(t.connected[0][3])),{firstName:'Anna',lastName:'',phone:'+36301234567',accountType:'private'});
 assert.equal(t.getSelectedModel(),t.model);
});

test('failed hosted authentication stays on the form and reports the failure without opening demo data',async()=>{
 const t=await setup({hosted:true,connectApi:async()=>{throw apiError('Hibásak a bejelentkezési adatok.',401);}});
 await submitHostedAuth(t,hostedCredentials);await settle();
 assert.equal(t.getSelectedModel(),null);
 assert.ok(t.document.getElementById('hosted-auth-form'));
 const error=t.document.getElementById('auth-error');
 assert.ok(error);assert.match(error.textContent,/Hibásak a bejelentkezési adatok/);
 assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Demó munkatér|A következő fejezeted/);
});

test('hosted settings omit the developer API selector and explicit logout returns to the public landing',async()=>{
 const t=await setup({hosted:true,authenticated:true});
 await t.click({page:'settings'});
 const settings=t.document.getElementById('app').innerHTML;
 assert.match(settings,/Kijelentkezés/);
 assert.doesNotMatch(settings,/id="api-form"|name="baseUrl"|vissza a demóhoz/i);
 await t.click({action:'disconnect'});
 assert.equal(t.getSelectedModel(),null);
 assert.equal(t.disconnected.length,1);
 assert.equal(t.ctx.location.hash,'#landing');
 assert.equal(t.document.getElementById('hosted-auth-form'),null);
 assert.ok(t.document.getElementById('landing-location-input'));assert.equal(t.document.getElementById('landing-region'),null);
 assert.match(t.document.getElementById('app').innerHTML,/landing-search-card/);
 assert.doesNotMatch(t.document.getElementById('app').innerHTML,/sidebar|Demó munkatér/);
 assert.ok(t.landingCalls.length>0,'Explicit logout loads the anonymous public preview');
 await t.click({action:'auth-mode',mode:'login'});
 assert.equal(t.ctx.location.hash,'#login');assert.ok(t.document.getElementById('hosted-auth-form'));
});

test('an expired hosted session detected during workspace loading clears the session and requests login',async()=>{
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>{throw apiError('A munkameneted lejárt.',401);}}});
 assert.equal(t.getSelectedModel(),null);
 assert.equal(t.disconnected.length,1);
 const html=t.document.getElementById('app').innerHTML;
 assert.ok(t.document.getElementById('hosted-auth-form'));
 assert.match(html,/lejárt/);
 assert.doesNotMatch(html,/Vissza a demóhoz|Demó munkatér/);
});

test('an expired hosted session during an action also returns to login without switching to the local demo',async()=>{
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{decide:async()=>{throw apiError('A munkameneted lejárt.',401);}}});
 await t.click({action:'pass'});
 assert.equal(t.getSelectedModel(),null);
 assert.ok(t.document.getElementById('hosted-auth-form'));
 assert.match(t.document.getElementById('app').innerHTML,/lejárt/);
 assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Vissza a demóhoz|Demó munkatér/);
});

test('a hosted API outage offers retry and keeps the authenticated API mode instead of substituting demo data',async()=>{
 const fixture=createModel({getItem:()=>null,setItem:()=>{}}).getState();
 let attempts=0;
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>{if(++attempts===1)throw apiError('A szerver átmenetileg nem érhető el.',503);return fixture;}}});
 const failed=t.document.getElementById('app').innerHTML;
 assert.match(failed,/A szerver átmenetileg nem érhető el/);
 assert.match(failed,/data-action="retry"/);
 assert.doesNotMatch(failed,/Vissza a demóhoz|Demó munkatér|A következő fejezeted/);
 assert.equal(t.getSelectedModel(),t.model);
 assert.equal(t.disconnected.length,0);
 await t.click({action:'retry'});
 assert.equal(t.getSelectedModel(),t.model);
 assert.match(t.document.getElementById('app').innerHTML,/workspace-active-profile/);
 assert.match(t.document.getElementById('app').innerHTML,/Tesztkörnyezet/);
});

test('hosted test credits use the server method and wait for its persisted balance before confirming success',async()=>{
 const persisted=createModel({getItem:()=>null,setItem:()=>{}}).getState();
 const before=persisted.credits,calls=[];
 let release;
 const granted=new Promise(resolve=>{release=resolve;});
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{
  getState:async()=>JSON.parse(JSON.stringify(persisted)),
  buyDemoCredits:async amount=>{calls.push(amount);await granted;persisted.credits+=amount;persisted.ledger.unshift({id:'server-test-grant',amount,description:'Szerveren mentett tesztfeltöltés',createdAt:'2026-11-03T10:00:00Z'});return{credits:persisted.credits};}
 }});
 await t.click({page:'credits'});
 const credits=t.document.getElementById('app').innerHTML;
 assert.match(credits,/Tesztkreditek feltöltése/);
 assert.doesNotMatch(credits,/Demófeltöltés|Stripe|data-action="checkout"/);for(const pack of creditPricing.CREDIT_PACKAGES)assert.ok(!credits.includes(creditPricing.formatCreditPrice(pack.amount)),'Test top-ups never display a monetary package price.');
 await t.click({action:'buy',amount:'50'});
 assert.match(t.document.getElementById('modal-root').innerHTML,/Ez ingyenes/);
 const clicked=t.click({action:'confirm-test-credits',amount:'50'});
 await settle();
 assert.deepEqual(calls,[50]);
 assert.equal(persisted.credits,before,'credits must not be changed before the API grant succeeds');
 assert.match(t.document.getElementById('modal-root').innerHTML,/Tesztkreditek hozzáadása/);
 release();await clicked;
 assert.equal(persisted.credits,before+50);
 assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 const updated=t.document.getElementById('app').innerHTML;
 assert.match(updated,new RegExp(`${before+50} <small>tesztkredit`));
 assert.match(updated,/Szerveren mentett tesztfeltöltés/);
 assert.match(t.document.getElementById('toast').textContent,/tesztkrediteket jóváírtuk/);
});

test('a rejected hosted test-credit grant preserves the balance and confirmation instead of reporting success',async()=>{
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{buyDemoCredits:async()=>{throw apiError('A tesztfeltöltés most nem sikerült.',503);}}});
 const before=t.model.getState();
 await t.click({page:'credits'});
 await t.click({action:'buy',amount:'20'});
 await t.click({action:'confirm-test-credits',amount:'20'});
 assert.equal(t.model.getState().credits,before.credits);
 assert.equal(t.model.getState().ledger.length,before.ledger.length);
 assert.match(t.document.getElementById('modal-root').innerHTML,/Tesztkreditek hozzáadása/);
 assert.match(t.document.getElementById('toast').textContent,/A tesztfeltöltés most nem sikerült/);
 assert.doesNotMatch(t.document.getElementById('toast').textContent,/jóváírtuk/);
});


test('new seller listings require condition and applicable floors while optional amenities remain unspecified',async()=>{
 const t=await setup();t.ui.openEditor('property');
 const html=t.document.getElementById('app').innerHTML;
 for(const name of ['constructionYear','floor','buildingFloors','balcony','insulated','airConditioning','solarPanels','privateGarden','condition','building','view','ceilingHeight','heatingType']){
  const control=t.document.getElementById('f-'+name);assert.ok(control,`${name} canonical control must be present`);assert.equal(control.type,'hidden');assert.equal(control.value,'');
 }
 const yearSlider=t.document.getElementById('f-constructionYear-slider');assert.equal(yearSlider.type,'range');assert.equal(yearSlider.getAttribute('min'),'0');assert.equal(yearSlider.getAttribute('max'),String(new Date().getUTCFullYear()-1940));assert.equal(t.document.getElementById('f-constructionYearExact').checked,false);assert.equal(t.document.getElementById('f-constructionAge'),null);assert.equal(t.document.getElementById('constructionYear-value').textContent,'Nincs megadva');
 const heaters=t.document.getElementById('entity-form').querySelectorAll('button').filter(button=>button.dataset.attributeName==='heatingType');assert.deepEqual(heaters.map(button=>button.dataset.attributeValue),[...propertyAttributes.HEATING_OPTIONS]);assert.equal(t.document.getElementById('f-secondaryHeatingType'),null);assert.ok(html.includes('Nincs fűtés'));assert.equal((html.match(/name="parkingTypes"/g)||[]).length,propertyAttributes.PARKING_OPTIONS.length);
 await chooseLocation(t,'city:Solymár');
 await submitEntity(t,{street:testStreetName(t),houseNumber:'12/A',title:'Kötelező és opcionális jellemzők',type:'Lakás',price:'82',area:'64',wholeRooms:'3',halfRooms:'0',floor:'',buildingFloors:'',condition:'',building:'',constructionAge:'',view:'',ceilingHeight:'',insulated:'',airConditioning:'',solarPanels:'',images:''});await settle();
 assert.equal(editorStep(t),3);assert.equal(t.model.getState().properties.some(item=>item.title==='Kötelező és opcionális jellemzők'),false);assert.equal(t.document.getElementById('condition-validation-error').hidden,false);
 delete t.document.getElementById('entity-form').values;
 chooseOptionalCard(t,'condition','Átlagos');await editorAction(t,'editor-next');assert.equal(editorStep(t),3);assert.equal(t.document.getElementById('floor-validation-error').hidden,false);
 chooseOptionalCard(t,'floor',0);await editorAction(t,'editor-next');assert.equal(editorStep(t),3);assert.equal(t.document.getElementById('buildingFloors-validation-error').hidden,false);
 chooseOptionalCard(t,'buildingFloors',0);await advanceEditor(t,5);submitEditor(t);await settle();
 const saved=t.model.getState().properties.find(item=>item.title==='Kötelező és opcionális jellemzők');assert.ok(saved);assert.equal(saved.condition,'Átlagos');assert.equal(saved.floor,0);assert.equal(saved.buildingFloors,0);
 for(const name of ['balcony','insulated','airConditioning','solarPanels'])assert.equal(saved[name],null,name);
 for(const name of ['building','view','ceilingHeight'])assert.equal(saved[name],'',name);assert.equal(saved.constructionYear,null);assert.equal(saved.constructionYearExact,false);
});

test('the early construction-year range has ten distinct positions with one canonical value',async()=>{
 const t=await setup({initialRaw:configuredCriteriaRaw('property')});t.ui.openEditor('property','own-p1');await advanceEditor(t,3);
 const slider=t.document.getElementById('f-constructionYear-slider'),input=t.document.getElementById('f-constructionYear'),exact=t.document.getElementById('f-constructionYearExact'),now=new Date().getUTCFullYear();
 const scale=t.document.getElementById('app').innerHTML.match(/<div class="construction-year-scale"[^>]*>([\s\S]*?)<\/div>/)[1],maximum=Number(slider.max),ticks=[...scale.matchAll(/<span[^>]* data-year="(\d+)" data-index="(\d+)" style="left:([\d.]+)%"([^>]*)>(\d+)<\/span>/g)];
 assert.match(scale,/^<small class="construction-year-unknown">Nincs megadva<\/small>/);assert.equal(ticks.length,Math.floor((now-1950)/10)+1+(now%10?1:0));
 assert.equal(ticks[0][5],'1950');assert.equal(ticks[0][2],'10');assert.match(ticks[0][4],/title="1950 vagy az előtti"/);
 for(const tick of ticks){const index=Number(tick[1])-1950+10;assert.equal(Number(tick[2]),index);assert.equal(Number(tick[3]),index/maximum*100,'Year labels stay on their actual slider positions, including the last 1950-or-earlier point');}
 assert.equal(Number(ticks[1][2])-Number(ticks[0][2]),10,'The first year label has the same decade spacing as later labels');
 for(let index=1;index<=10;index++){
  slider.value=String(index);formInputEvent(t,slider,'input');formInputEvent(t,slider,'change');assert.equal(input.value,'1950');assert.equal(slider.value,String(index),'Dragging across the broader early-year region must not snap the thumb back');assert.equal(t.document.getElementById('constructionYear-value').textContent,'1950 vagy az előtti');assert.equal(exact.checked,false);assert.equal(exact.disabled,true);
 }
 slider.value='0';formInputEvent(t,slider,'input');assert.equal(input.value,'');assert.equal(t.document.getElementById('constructionYear-value').textContent,'Nincs megadva');
 slider.value='11';formInputEvent(t,slider,'input');assert.equal(input.value,'1951');assert.equal(exact.disabled,false);assert.equal(t.document.getElementById('constructionYear-value').textContent,'1951 körüli');
 slider.value=slider.getAttribute('max');formInputEvent(t,slider,'input');assert.equal(input.value,String(now));assert.equal(t.document.getElementById('constructionYear-value').textContent,`${now} körüli`);exact.checked=true;formInputEvent(t,exact);assert.equal(t.document.getElementById('constructionYear-value').textContent,String(now));
});

test('year precision, cycling amenities and financed lift-compatible searches survive real form saves',async()=>{
 const t=await setup({initialRaw:configuredCriteriaRaw('property')}),year=new Date().getUTCFullYear()-7;t.ui.openEditor('property','own-p1');await advanceEditor(t,3);
 chooseConstructionYear(t,year);assert.equal(t.document.getElementById('constructionYear-value').textContent,`${year} körüli`);chooseConstructionYear(t,year,true);assert.equal(t.document.getElementById('constructionYear-value').textContent,String(year));
 chooseConstructionYear(t,1950);assert.equal(t.document.getElementById('constructionYear-exact-field').hidden,true);assert.equal(t.document.getElementById('f-constructionYearExact').checked,false);assert.equal(t.document.getElementById('constructionYear-value').textContent,'1950 vagy az előtti');
 chooseConstructionYear(t,null);assert.equal(t.document.getElementById('constructionYear-value').textContent,'Nincs megadva');chooseConstructionYear(t,year,true);
 await advanceEditor(t,4);for(const name of ['balcony','airConditioning','privateGarden','insulated','solarPanels'])for(const value of [null,true,false,null]){chooseOptionalCard(t,name,value);assert.equal(t.document.getElementById('f-'+name).value,value==null?'':String(value));}
 chooseOptionalCard(t,'airConditioning',true);await editorAction(t,'editor-back');assert.equal(t.document.getElementById('f-constructionYear').value,String(year));assert.equal(t.document.getElementById('f-constructionYearExact').checked,true);await advanceEditor(t,5);submitEditor(t);await settle();
 const property=t.model.getState().properties.find(row=>row.id==='own-p1');assert.equal(property.constructionYear,year);assert.equal(property.constructionYearExact,true);assert.equal(property.airConditioning,true);assert.equal(property.balcony,null);
 t.ui.openEditor('search','own-s1');await advanceEditor(t,3);changeChoice(t,editorChoice(t,'floors','1'),true);const higher=t.document.getElementById('f-higherFloorWithElevator');assert.equal(higher.type,'checkbox');changeChoice(t,higher,true);await advanceEditor(t,5);
 const financing=t.document.getElementById('entity-form').querySelectorAll('button').filter(button=>button.dataset.attributeName==='financing');assert.deepEqual(financing.map(button=>button.dataset.attributeValue),['Önerő','Főként önerő','Hitel']);chooseOptionalCard(t,'financing','Főként önerő');await editorAction(t,'editor-back');await editorAction(t,'editor-next');assert.equal(t.document.getElementById('f-financing').value,'Főként önerő');submitEditor(t);await settle();
 const search=t.model.getState().searches.find(row=>row.id==='own-s1');assert.equal(search.higherFloorWithElevator,true);assert.equal(search.financing,'Főként önerő');
});

test('search checkboxes serialize several choices per category and can all be cleared',async()=>{
 const t=await setup();t.ui.openEditor('search');await chooseLocation(t,'district:Budapest:13');
 const html=t.document.getElementById('app').innerHTML;
 assert.match(html,/<fieldset id="conditions-group" class="[^"]*attribute-group[^"]*"[^>]*><legend>Állapot/);
 assert.match(html,/Többet is megjelölhetsz/);
 assert.equal(t.document.getElementById('entity-form').querySelectorAll('input').filter(input=>input.name==='buildings').length,12);
 await submitEntity(t,[...Object.entries(searchValues('Részletes keresés')),['conditions','Jó'],['conditions','Új/felújított'],['buildings','Tégla'],['buildings','Panel'],['constructionAges','10 évnél fiatalabb'],['constructionAges','10–30 év közötti'],['views','Kertre néző'],['views','Panorámás'],['ceilingHeight','3 m feletti'],['floors','-1'],['floors','0'],['floors','11']]);
 await settle();
 let saved=t.model.getState().searches.find(item=>item.title==='Részletes keresés');assert.ok(saved);
 assert.deepEqual([...saved.conditions],['Jó','Új/felújított']);assert.deepEqual([...saved.buildings],['Tégla','Panel']);
 assert.deepEqual([...saved.constructionAges],['10 évnél fiatalabb','10–30 év közötti']);assert.deepEqual([...saved.views],['Kertre néző','Panorámás']);
 assert.deepEqual([...saved.floors],[-1,0,8]);assert.equal(saved.ceilingHeight,'3 m feletti');
 t.ui.openEditor('search',saved.id);
 const edited=t.document.getElementById('app').innerHTML;
 assert.match(edited,/name="conditions" value="Jó" checked/);assert.equal(editorChoice(t,'floors','-1').checked,true);
 await submitEntity(t,searchValues('Részletes keresés'));await settle();
 saved=t.model.getState().searches.find(item=>item.id===saved.id);
 for(const name of ['conditions','buildings','constructionAges','views','heatingTypes','floors'])assert.equal(saved[name].length,0,name);
 assert.equal(saved.ceilingHeight,'');
});

test('seller condition is required for residential types while land omits residential facts and numbered floors apply to flats and business premises',async()=>{
 for(const type of ['Lakás','Üzlethelyiség','Ház','Telek']){
  const t=await setup({initialRaw:configuredCriteriaRaw('property')});t.ui.openEditor('property','own-p1');await editorAction(t,'editor-step-button-1');chooseEditorType(t,type);
  if(type==='Ház')t.document.getElementById('f-lotArea').value='650';await advanceEditor(t,3);
  const applicable=['Lakás','Üzlethelyiség'].includes(type);
  for(const name of ['floor','buildingFloors']){assert.equal(t.document.getElementById('f-'+name).disabled,!applicable);assert.equal(t.document.getElementById('required-f-'+name).hidden,type!=='Lakás');}
  if(type==='Telek'){assert.equal(t.document.getElementById('f-condition').disabled,true);await editorAction(t,'editor-next');assert.equal(editorStep(t),4);continue;}
  chooseOptionalCard(t,'condition',null);await editorAction(t,'editor-next');assert.equal(editorStep(t),3);assert.equal(t.document.getElementById('condition-validation-error').hidden,false);
  chooseOptionalCard(t,'condition','Jó');await editorAction(t,'editor-next');assert.equal(editorStep(t),4);
 }
});

test('seller inputs preserve explicit no, unknown amenities and existing higher floor values',async()=>{
 const t=await setup();t.ui.openEditor('property');await chooseLocation(t,'district:Budapest:13');
 await submitEntity(t,{street:testStreetName(t),houseNumber:'12/A',title:'Részletes eladó lakás',type:'Lakás',price:'78',area:'65',wholeRooms:'3',halfRooms:'0',floor:'12',buildingFloors:'12',condition:'Jó',building:'Csúsztatott zsalu',constructionAge:'31–40 év közötti',view:'Panorámás',ceilingHeight:'3 m feletti',heatingType:'Hőszivattyú',energyRating:'A+',energyRatingScheme:'2023',parkingTypes:'Mélygarázs',insulated:'false',airConditioning:'true',solarPanels:'',images:''});await settle();
 const saved=t.model.getState().properties.find(item=>item.title==='Részletes eladó lakás');assert.ok(saved);
 assert.equal(saved.floor,12);assert.equal(saved.insulated,false);assert.equal(saved.airConditioning,true);assert.equal(saved.solarPanels,null);
 assert.equal(saved.building,'Csúsztatott zsalu');assert.equal(saved.energyRating,'A+');
 t.ui.openEditor('property',saved.id);
 const html=t.document.getElementById('modal-root').innerHTML;
 assert.equal(t.document.getElementById('f-floor').value,'12');assert.equal(t.document.getElementById('f-floorOther').value,'12');assert.equal(t.document.getElementById('floor-other-field').hidden,false);
 assert.equal(t.document.getElementById('f-insulated').value,'false');assert.match(t.document.getElementById('insulated-state').innerHTML,/Nincs/);
 assert.equal(t.document.getElementById('f-heatingType').value,'Hőszivattyú');
});

test('candidate detail navigation shows chosen attributes and amenities without inventing an unknown floor',async()=>{
 const key=publicSourceKey('property','d'),item={id:'detail-p',kind:'property',pair:{propertyId:'detail-p',searchId:'own-s1'},publicListingKey:key,title:'Részletes jelölt',city:'Budapest',locationId:'district:Budapest:13',type:'Lakás',price:75,area:60,rooms:3,condition:'Felújított',building:'Tégla',floor:null,constructionAge:'10–30 év közötti',view:'Kertre néző',ceilingHeight:'3 m alatti',heatingType:'Hőszivattyú',insulated:false,energyRating:'A+',airConditioning:true,solarPanels:null,parkingType:'Fedett beálló',images:[]};
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{feed:async()=>[item]},fetchPublicListing:async()=>({kind:'property',key,sourceKey:key,title:item.title,listing:propertyAttributes.normalizePropertyAttributes(item)})});
 let html=t.document.getElementById('app').innerHTML;assert.doesNotMatch(html,/Földszint|0\. emelet/);
 t.ui.openDetails();await settle();html=t.document.getElementById('app').innerHTML;assert.equal(t.ctx.location.pathname,'/ingatlan/'+key);assert.equal(t.ctx.location.hash,'');assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 for(const value of ['Új/felújított','Kertre néző',`${new Date().getUTCFullYear()-20} körüli`,'3 m alatti','Hőszivattyú','Fedett beálló','Szigetelés','Nincs','Légkondi','Van'])assert.ok(html.includes(value),value);
 assert.doesNotMatch(html,/Napelem/,'unknown solar panels must not be rendered as no');
 await t.click({action:'public-listing-back'});await settle();assert.ok(t.document.getElementById('candidate'));
});

test('search city-region choices show settlement counts and preserve compact IDs beside exact towns through edit and removal',async()=>{
 const t=await setup();t.ui.openEditor('search');
 const html=t.document.getElementById('app').innerHTML;
 assert.doesNotMatch(html,/A településszám a központot is tartalmazza|Települést, városrészt vagy utcát/);
 assert.doesNotMatch(html,/class="location-source"|<footer class="form-sources-footer">/);
 assert.doesNotMatch(html,/class="neighborhood-source"|Városkörnyékek:|Magyar Posta Partner Extra/);
 await chooseLocation(t,'area:Debrecen');await chooseLocation(t,'city:Solymár');
 let chips=t.document.getElementById('location-chips');
 assert.match(chips.innerHTML,/Debrecen és környéke \(13 település\)/);
 assert.match(chips.innerHTML,/Solymár/);
 await submitEntity(t,searchValues('Városkörnyék és másik település'));await settle();
 let saved=t.model.getState().searches.find(item=>item.title==='Városkörnyék és másik település');
 assert.ok(saved);assert.deepEqual([...saved.locationIds],['area:Debrecen','city:Solymár']);
 assert.equal(saved.locationIds.length,2,'a region remains one selected location instead of expanding its members');
 await t.click({page:'searches'});
 assert.match(t.document.getElementById('app').innerHTML,/Debrecen és környéke \(13 település\)/);
 t.ui.openEditor('search',saved.id);chips=t.document.getElementById('location-chips');
 assert.match(chips.innerHTML,/Debrecen és környéke \(13 település\)/);
 const target={dataset:{removeLocation:'area:Debrecen'},closest:()=>target};chips.handlers.click({target});
 assert.doesNotMatch(chips.innerHTML,/Debrecen/);assert.match(chips.innerHTML,/Solymár/);
 await submitEntity(t,searchValues('Városkörnyék és másik település'));await settle();
 saved=t.model.getState().searches.find(item=>item.id===saved.id);
 assert.deepEqual([...saved.locationIds],['city:Solymár']);
});

test('a city-region is selectable by keyboard as one counted search location',async()=>{
 const t=await setup();t.ui.openEditor('search');
 const input=t.document.getElementById('location-input');input.value='Budapest és környéke';input.handlers.input();await settle();
 assert.match(t.document.getElementById('location-options').innerHTML,/Budapest és környéke \(81 település\)/);
 key(input,'ArrowDown');key(input,'Enter');
 assert.equal(input.value,'');assert.equal(input.getAttribute('aria-expanded'),'false');
 assert.match(t.document.getElementById('location-chips').innerHTML,/Budapest és környéke \(81 település\)/);
 await submitEntity(t,searchValues('Főváros és környéke'));await settle();
 const saved=t.model.getState().searches.find(item=>item.title==='Főváros és környéke');
 assert.ok(saved);assert.deepEqual([...saved.locationIds],['area:Budapest']);
});

test('seller suggestions and a forged picker action cannot assign a broad city-region to a property',async()=>{
 const t=await setup();t.ui.openEditor('property');
 const input=t.document.getElementById('location-input'),list=t.document.getElementById('location-options');
 input.value='Debrecen';input.handlers.input();await settle();
 assert.match(list.innerHTML,/data-location-id="city:Debrecen"/);
 assert.doesNotMatch(list.innerHTML,/data-location-id="area:/);
 assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Városkörnyékek:/);
 const target={dataset:{locationId:'area:Debrecen'},closest:()=>target};list.handlers.click({target});
 assert.equal(t.document.getElementById('location-chips').innerHTML,'');
 assert.equal(input.value,'Debrecen','rejecting a forged region action must not silently consume the typed query');
 await chooseLocation(t,'city:Debrecen');
 await submitEntity(t,{street:testStreetName(t),houseNumber:'12/A',title:'Pontos településen lévő lakás',type:'Lakás',price:'65',area:'62',wholeRooms:'3',halfRooms:'0',floor:'0',buildingFloors:'3',images:'',condition:'Jó',building:''});await settle();
 const saved=t.model.getState().properties.find(item=>item.title==='Pontos településen lévő lakás');
 assert.ok(saved);assert.equal(saved.locationId,'city:Debrecen');
});

test('seller illustrated heating and multiple parking choices persist with exact room counts while retired fields are discarded',async()=>{
 const raw=configuredCriteriaRaw('property');raw.properties.find(property=>property.id==='own-p1').secondaryHeatingType='Klíma';
 const t=await setup({initialRaw:raw});t.ui.openEditor('property','own-p1');
 const html=t.document.getElementById('app').innerHTML,buttons=t.document.getElementById('entity-form').querySelectorAll('button').filter(button=>button.dataset.attributeName==='heatingType');
 assert.deepEqual(buttons.map(button=>button.dataset.attributeValue),[...propertyAttributes.HEATING_OPTIONS]);assert.equal(t.document.getElementById('f-secondaryHeatingType'),null);assert.doesNotMatch(html,/Kiegészítő fűtés|id="f-rooms"|id="f-parkingType"/);
 await submitEntity(t,[...Object.entries({street:testStreetName(t),houseNumber:'12/A',title:'Egész és fél szobák',type:'Lakás',price:'82.5',area:'64.5',wholeRooms:'2',halfRooms:'3',floor:'-1',buildingFloors:'3',condition:'Átlagos',heatingType:'Nincs fűtés',images:''}),['parkingTypes','Garázs'],['parkingTypes','Udvari beálló']]);await settle();
 const saved=t.model.getState().properties.find(item=>item.id==='own-p1');assert.equal(saved.title,'Egész és fél szobák');assert.equal(saved.wholeRooms,2);assert.equal(saved.halfRooms,3);assert.equal(saved.rooms,3.5);assert.equal(saved.floor,-1);assert.equal(saved.heatingType,'Nincs fűtés');assert.equal(Object.hasOwn(saved,'secondaryHeatingType'),false,'Retired supplemental heating is not persisted by the editor');assert.deepEqual([...saved.parkingTypes],['Garázs','Udvari beálló']);
 t.ui.openEditor('property',saved.id);assert.equal(t.document.getElementById('f-wholeRooms').value,'2');assert.equal(t.document.getElementById('f-halfRooms').value,'3');
 assert.match(t.document.getElementById('app').innerHTML,/name="parkingTypes" value="Garázs" checked/);
 await t.click({page:'properties'});assert.match(t.document.getElementById('app').innerHTML,/2 egész \+ 3 fél szoba/);
});

function guardedEvent(values={}){return {...values,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;}};}
test('all entity numeric inputs block signs through keys, mobile beforeinput, paste and input fallback while preserving decimals and empty bounds',async()=>{
 const t=await setup();
 for(const kind of ['property','search']){
  t.ui.openEditor(kind);
  const inputs=t.document.getElementById('entity-form').querySelectorAll('input[type="number"]');assert.ok(inputs.length>=(kind==='property'?5:4));if(kind==='search')for(const name of ['minRooms','maxRooms'])assert.equal(t.document.getElementById('f-'+name).type,'hidden','Room limits use readonly counters rather than editable numeric inputs');
  for(const input of inputs){
   for(const character of ['-','−','+','e','E'])assert.equal(key(input,character).defaultPrevented,true,`${kind} ${input.id} blocks ${character}`);
   const mobile=guardedEvent({data:'-12',inputType:'insertText'});input.handlers.beforeinput(mobile);assert.equal(mobile.defaultPrevented,true);
   const paste=guardedEvent({clipboardData:{getData:()=>'-12'}});input.handlers.paste(paste);assert.equal(paste.defaultPrevented,true);
   input.value='12';input.handlers.input();input.value='-12';input.handlers.input();assert.equal(input.value,'12');input.value='1e-2';input.handlers.input();assert.equal(input.value,'12');
   input.value='';input.handlers.input();assert.equal(input.value,'');
  }
  const decimal=t.document.getElementById(kind==='property'?'f-price':'f-minPrice');decimal.value='12.5';decimal.handlers.input();assert.equal(decimal.value,'12.5');
 }
 t.ui.openEditor('property');const whole=t.document.getElementById('f-wholeRooms'),half=t.document.getElementById('f-halfRooms');
 assert.equal(key(whole,'.').defaultPrevented,true);assert.equal(key(half,',').defaultPrevented,true);
 whole.value='0';whole.handlers.input();half.value='0';half.handlers.input();assert.match(whole.validationMessage,/legalább egy/);half.value='1';half.handlers.input();assert.equal(whole.validationMessage,'');
 assert.doesNotMatch(t.document.getElementById('modal-root').innerHTML,/negatív/);
});

test('house forms require lot area only for sellers and hide or disable floor, balcony and elevator on both sides',async()=>{
 const t=await setup();
 for(const kind of ['property','search']){
  t.ui.openEditor(kind);const type=t.document.getElementById('f-type');type.value='Ház';type.handlers.change();
  assert.match(t.document.getElementById('entity-amenities').className,/hidden/);for(const name of ['balcony','elevator'])assert.equal(t.document.getElementById(`f-${name}`).disabled,true);
  if(kind==='property'){assert.equal(t.document.getElementById('f-lotArea').required,true);assert.equal(t.document.getElementById('f-lotArea').disabled,false);assert.equal(t.document.getElementById('f-floor').disabled,true);assert.match(t.document.getElementById('property-floor-field').className,/hidden/);}
  else{assert.equal(t.document.getElementById('floors-group').disabled,true);assert.match(t.document.getElementById('floors-group').className,/hidden/);}
  type.value='Lakás';type.handlers.change();assert.doesNotMatch(t.document.getElementById('entity-amenities').className,/hidden/);assert.equal(t.document.getElementById('f-balcony').disabled,false);
  if(kind==='property'){assert.equal(t.document.getElementById('f-lotArea').required,false);assert.equal(t.document.getElementById('f-lotArea').disabled,true);assert.equal(t.document.getElementById('f-floor').disabled,false);}else assert.equal(t.document.getElementById('floors-group').disabled,false);
 }
 t.ui.openEditor('property');await chooseLocation(t,'city:Debrecen');await submitEntity(t,{street:testStreetName(t),houseNumber:'12/A',title:'Ház mezőtisztítás',type:'Ház',price:'99.5',area:'120.5',wholeRooms:'2',halfRooms:'3',lotArea:'650',floor:'3',condition:'Jó',balcony:'on',elevator:'on',images:''});await settle();
 const property=t.model.getState().properties.find(item=>item.title==='Ház mezőtisztítás');assert.ok(property);assert.equal(property.floor,null);assert.equal(property.balcony,null);assert.equal(property.elevator,false);
 t.ui.openEditor('search');await chooseLocation(t,'city:Debrecen');await submitEntity(t,[...Object.entries({...searchValues('Ház keresési mezőtisztítás'),type:'Ház',balcony:'on',elevator:'on'}),['floors','-1'],['heatingTypes','Gázkazán'],['heatingTypes','Hőszivattyú']]);await settle();
 const search=t.model.getState().searches.find(item=>item.title==='Ház keresési mezőtisztítás');assert.ok(search);assert.deepEqual([...search.floors],[]);assert.equal(search.balcony,false);assert.equal(search.elevator,false);assert.deepEqual([...search.heatingTypes],['Gázkazán / cirkó','Hőszivattyú']);
});

test('legacy arbitrary room totals are never rounded and existing heating or parking text remains selectable',async()=>{
 const demo=createModel({getItem:()=>null,setItem:()=>{}}).getState();demo.properties[0]={...demo.properties[0],id:'legacy-property',rooms:3.2,wholeRooms:null,halfRooms:null,heatingType:'Régi vegyes rendszer',parkingType:'Régi garázs és beálló',parkingTypes:undefined};
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>demo}});t.ui.openEditor('property','legacy-property');const html=t.document.getElementById('app').innerHTML;
 assert.equal(t.document.getElementById('f-wholeRooms').value,'');assert.equal(t.document.getElementById('f-halfRooms').value,'');assert.equal(t.document.getElementById('f-heatingType').value,'Régi vegyes rendszer');const existing=t.document.getElementById('entity-form').querySelectorAll('button').find(button=>button.dataset.attributeName==='heatingType'&&button.dataset.attributeValue==='Régi vegyes rendszer');assert.ok(existing);assert.equal(existing.getAttribute('aria-pressed'),'true');assert.match(html,/name="parkingTypes" value="Régi garázs és beálló" checked/);
});


function chooseReport(t,reason){for(const option of accountHelpers.REPORT_REASON_OPTIONS){const input=t.document.getElementById('f-reportReason-'+option.value);if(input)input.checked=option.value===reason;}}
function accountFixture(mutate){let raw;const local=createModel({getItem:()=>null,setItem:(_key,value)=>{raw=JSON.parse(value);}});local.activate('search','own-s1');mutate(raw);return raw;}
function unrelatedAgentListingFixture(){return accountFixture(raw=>{
 // Reporting and account badges concern a fresh agent, not the owner whose
 // other property is already connected to this search in the default seed.
 const owner=raw.users.find(user=>user.id==='u2'),ownerId='unconnected-agent';
 raw.users.push({...owner,id:ownerId});raw.properties.find(item=>item.id==='p2').ownerId=ownerId;
});}
async function advanceToRecommendation(t,predicate){
 for(let attempts=0;attempts<50;attempts++){
  const candidate=t.model.feed()[0];assert.ok(candidate,'The expected recommendation must remain reachable before exhausting the feed');
  if(predicate(candidate))return;
  t.model.decide(candidate,false);await t.ui.render();
 }
 assert.fail('The expected recommendation was not reached within one full feed page');
}
test('hosted and settings registration both offer account types and send the selected agent role',async()=>{
 const hosted=await setup({hosted:true});await hosted.click({action:'auth-mode',mode:'register'});
 const registration=hosted.document.getElementById('app').innerHTML;assert.match(registration,/id="f-accountType"/);assert.match(registration,/name="accountType" value="private" type="radio"/);assert.match(registration,/name="accountType" value="agent" type="radio"/);assert.match(registration,/Magánszemély/);assert.match(registration,/Ingatlanközvetítő/);assert.doesNotMatch(registration,/<select[^>]*accountType/);
 await submitHostedAuth(hosted,{...hostedCredentials,firstName:'Anna',lastName:'Közvetítő',phone:'+36 30 555 0199',accountType:'agent'});await settle();assert.equal(hosted.connected[0][3].accountType,'agent');
 const legacy=await setup();await legacy.click({page:'settings'});const choices=legacy.document.getElementById('api-accountType');assert.ok(choices);assert.equal(legacy.document.getElementById('api-accountType-private').checked,true);assert.equal(legacy.document.getElementById('api-accountType-agent').checked,false);
 legacy.document.getElementById('register-toggle').handlers.change({target:{checked:true}});assert.doesNotMatch(legacy.document.getElementById('register-name').className,/hidden/);assert.equal(legacy.document.getElementById('f-registerPhone').required,true);assert.equal(legacy.document.getElementById('f-registerPhone').type,'tel');assert.equal(legacy.document.getElementById('f-registerPhone').getAttribute('aria-describedby'),'f-registerPhone-privacy');
 const form=legacy.document.getElementById('api-form');form.values={baseUrl:'https://api.example.test',email:'agent@example.test',password:'LongPassword2026!',register:'on',registerFirstName:'Eszter',registerLastName:'Közvetítő',registerPhone:'+36 30 555 0198',accountType:'agent'};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(legacy.connected[0][3].accountType,'agent');assert.equal(legacy.connected[0][3].phone,'+36305550198');
});
test('foreign owner labels are explicit while agent-owned workspace cards, summaries and activation choices hide them',async()=>{
 const t=await setup({initialRaw:unrelatedAgentListingFixture()});assert.match(t.document.getElementById('app').innerHTML,/account-badge private-badge/);
 await advanceToRecommendation(t,candidate=>candidate.ownerAccountType==='agent');
 assert.match(t.document.getElementById('app').innerHTML,/account-badge agent-badge/);t.ui.openDetails();await settle();assert.match(t.document.getElementById('app').innerHTML,/Ingatlanközvetítő/);assert.ok(t.document.getElementById('public-listing'));await t.click({action:'public-listing-back'});await settle();
 await t.click({action:'like'});await t.click({action:'close'});await t.click({action:'tab',tab:'liked'});assert.match(t.document.getElementById('app').innerHTML,/account-badge agent-badge/);await t.click({page:'matches'});assert.match(t.document.getElementById('app').innerHTML,/account-badge agent-badge/);
 const raw=accountFixture(raw=>{raw.users.find(user=>user.id==='me').accountType='agent';});const agent=await setup({initialRaw:raw});assert.ok(agent.model.feed().every(item=>item.ownerAccountType==='private'));
 for(const page of ['properties','searches']){await agent.click({page});assert.doesNotMatch(agent.document.getElementById('app').innerHTML,/account-badge/);}
 agent.ui.openActivation();assert.doesNotMatch(agent.document.getElementById('modal-root').innerHTML,/account-badge/);await agent.click({action:'close'});
 await agent.click({action:'activate-one',kind:'property',id:'own-p1'});assert.ok(agent.model.feed().every(item=>item.ownerAccountType==='private'));assert.match(agent.document.getElementById('app').innerHTML,/account-badge private-badge/);
 await agent.click({page:'settings'});const html=agent.document.getElementById('app').innerHTML;assert.match(html,/Fióktípus: <strong>Ingatlanközvetítő/);assert.doesNotMatch(html.match(/<form[^>]*id="profile-form"[\s\S]*?<\/form>/)[0],/name="accountType"/);
});
test('reporting requires one reason, awaits persistence and allows another reason without revealing timestamps',async()=>{
 const t=await setup(),before=t.model.getState();await t.click({action:'report-account',kind:'property',id:'p1'});let html=t.document.getElementById('modal-root').innerHTML;assert.match(html,/Milyen szabálytalanságot tapasztaltál\?/);assert.doesNotMatch(html,/<select|Jelentés oka|Korábban jelzett ok/);for(const option of accountHelpers.REPORT_REASON_OPTIONS)assert.ok(html.includes(`value="${option.value}"`));
 await t.click({action:'confirm-report',kind:'property',id:'p1'});assert.equal(t.document.activeElement.id,'f-reportReason-suspected_agent');assert.deepEqual(t.model.getState().reportedEntities,[]);await t.click({action:'close'});
 let release;const wait=new Promise(resolve=>{release=resolve;});const original=t.model.reportAccount;t.model.reportAccount=async(...args)=>{await wait;return original(...args);};
 await t.click({action:'report-account',kind:'property',id:'p1'});chooseReport(t,'suspected_agent');const sending=t.click({action:'confirm-report',kind:'property',id:'p1'});await settle();assert.deepEqual(t.model.getState().reportedEntities,[]);assert.match(t.document.getElementById('modal-root').innerHTML,/Jelentés elküldése/);
 release();await sending;assert.deepEqual(t.model.getState().reportedEntities,[{entityKind:'property',entityId:'p1',reason:'suspected_agent'}]);assert.equal(t.model.getState().credits,before.credits);assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.match(t.document.getElementById('toast').textContent,/A jelentésedet elmentettük/);
 html=t.document.getElementById('app').innerHTML;assert.match(html,/data-action="report-account" data-kind="property" data-id="p1">/);assert.doesNotMatch(html,/\d{4}-\d{2}-\d{2}T|reportedAt|CreatedAt/);
 await t.click({action:'report-account',kind:'property',id:'p1'});assert.doesNotMatch(t.document.getElementById('modal-root').innerHTML,/Korábban jelzett ok|Jelentés oka/);chooseReport(t,'misleading_content');await t.click({action:'confirm-report',kind:'property',id:'p1'});assert.equal(t.model.getState().reportedEntities.length,2);
 await t.click({action:'report-account',kind:'property',id:'p1'});chooseReport(t,'misleading_content');await t.click({action:'confirm-report',kind:'property',id:'p1'});assert.equal(t.model.getState().reportedEntities.length,2);assert.match(t.document.getElementById('toast').textContent,/már jelentetted/);
});
test('agent listings offer applicable report reasons and failed saves retain the selected reason for retry',async()=>{
 const t=await setup({initialRaw:unrelatedAgentListingFixture()}),original=t.model.reportAccount;await t.click({action:'report-account',kind:'property',id:'own-p1'});assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 await advanceToRecommendation(t,candidate=>candidate.id==='p2');
 await t.click({action:'report-account',kind:'property',id:'p2'});const html=t.document.getElementById('modal-root').innerHTML;assert.doesNotMatch(html,/value="suspected_agent"/);assert.match(html,/value="misleading_content"/);assert.match(html,/value="other_violation"/);
 chooseReport(t,'misleading_content');t.model.reportAccount=async()=>{throw new Error('A jelentés mentése most nem sikerült.');};await t.click({action:'confirm-report',kind:'property',id:'p2'});assert.match(t.document.getElementById('modal-root').innerHTML,/Jelentés elküldése/);assert.match(t.document.getElementById('toast').textContent,/mentése most nem sikerült/);assert.equal(t.document.getElementById('f-reportReason-misleading_content').checked,true);assert.deepEqual(t.model.getState().reportedEntities,[]);
 t.model.reportAccount=original;await t.click({action:'confirm-report',kind:'property',id:'p2'});assert.deepEqual(t.model.getState().reportedEntities,[{entityKind:'property',entityId:'p2',reason:'misleading_content'}]);
});
test('public listing reporting works without a matching active profile and retains normal report validation and deduplication',async()=>{
 const seed=createModel({getItem:()=>null,setItem:()=>{}}),key=seed.feed().find(item=>item.id==='p1').publicListingKey,detail={...feedbackPublicProperty(key),key};
 for(const unavailableReason of ['no_active_profile','opposite_profile_required']){
  const raw=accountFixture(raw=>{raw.active=unavailableReason==='no_active_profile'?null:{kind:'property',id:'own-p1'};}),t=await setup({initialRaw:raw,hash:'#listing/property/'+key,fetchPublicListing:async()=>detail,getListingContext:async()=>({unavailableReason,active:null,item:null})}),before=t.model.getState();
  assert.match(t.document.getElementById('app').innerHTML,/data-action="public-listing-report"/);assert.doesNotMatch(t.document.getElementById('app').innerHTML.match(/<button[^>]*data-action="public-listing-report"[^>]*>/)[0],/data-id|ownerId/);
  await t.click({action:'public-listing-report',kind:'property',key:publicSourceKey('property','a')});assert.equal(t.document.getElementById('modal-root').innerHTML,'');
  await t.click({action:'public-listing-report',kind:'property',key});assert.match(t.document.getElementById('modal-root').innerHTML,/Milyen szabálytalanságot tapasztaltál/);
  await t.click({action:'confirm-listing-report'});assert.equal(t.document.activeElement.id,'f-reportReason-suspected_agent');assert.deepEqual(t.model.getState().reportedEntities,[]);
  chooseReport(t,'duplicate_listing');await t.click({action:'confirm-listing-report'});assert.deepEqual(t.model.getState().reportedEntities,[{entityKind:'property',entityId:'p1',reason:'duplicate_listing'}]);assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.match(t.document.getElementById('toast').textContent,/A jelentésedet elmentettük/);
  await t.click({action:'public-listing-report',kind:'property',key});chooseReport(t,'duplicate_listing');await t.click({action:'confirm-listing-report'});assert.equal(t.model.getState().reportedEntities.length,1);assert.match(t.document.getElementById('toast').textContent,/már jelentetted/);
  assert.deepEqual(t.model.getState().active,before.active);assert.equal(t.model.getState().credits,before.credits);assert.deepEqual(t.model.getState().decisions,before.decisions);
 }
});
test('public report failures preserve the selected reason and late replies cannot affect another dialog or route',async()=>{
 const key=createModel({getItem:()=>null,setItem:()=>{}}).feed().find(item=>item.id==='p1').publicListingKey,detail={...feedbackPublicProperty(key),key};
 const t=await setup({hash:'#listing/property/'+key,fetchPublicListing:async()=>detail,getListingContext:async()=>({unavailableReason:'no_active_profile',active:null,item:null})}),original=t.model.reportListing;
 await t.click({action:'public-listing-report',kind:'property',key});chooseReport(t,'misleading_content');t.model.reportListing=async()=>{throw new Error('A jelentés mentése most nem sikerült.');};await t.click({action:'confirm-listing-report'});assert.equal(t.document.getElementById('f-reportReason-misleading_content').checked,true);assert.match(t.document.getElementById('toast').textContent,/mentése most nem sikerült/);
 t.model.reportListing=original;await t.click({action:'confirm-listing-report'});assert.equal(t.model.getState().reportedEntities.length,1);
 await t.click({action:'public-listing-report',kind:'property',key});chooseReport(t,'other_violation');let finish;t.model.reportListing=async()=>new Promise(resolve=>{finish=resolve;});const sending=t.click({action:'confirm-listing-report'});await settle();t.ui.openModal('<h2>Másik folyamat</h2>');const replacement=t.document.querySelector('.modal'),toast=t.document.getElementById('toast').textContent;finish({alreadyReported:false});await sending;assert.equal(t.document.querySelector('.modal'),replacement);assert.match(t.document.getElementById('modal-root').innerHTML,/Másik folyamat/);assert.equal(t.document.getElementById('toast').textContent,toast);
 t.ui.closeModal();await t.click({action:'public-listing-report',kind:'property',key});chooseReport(t,'other_violation');const oldRouteSending=t.click({action:'confirm-listing-report'});await settle();t.ctx.location.hash='#landing';await t.ui.render();t.ui.openModal('<h2>Új oldalon dolgozom</h2>');const nextDialog=t.document.querySelector('.modal');finish({alreadyReported:false});await oldRouteSending;assert.equal(t.document.querySelector('.modal'),nextDialog);assert.equal(t.document.getElementById('toast').textContent,toast);
});
test('own, anonymous and unknown-ownership public listings cannot open a forged report dialog',async()=>{
 const key=publicSourceKey('property','a'),detail={...feedbackPublicProperty(key),key};
 for(const options of [{hosted:true},{getListingContext:async()=>({unavailableReason:'own_listing',active:null,item:null})},{getListingContext:async()=>null}]){
  const t=await setup({...options,hash:'#listing/property/'+key,fetchPublicListing:async()=>detail});assert.doesNotMatch(t.document.getElementById('app').innerHTML,/data-action="public-listing-report"/);await t.click({action:'public-listing-report',kind:'property',key});assert.equal(t.document.getElementById('modal-root').innerHTML,'');await t.click({action:'confirm-listing-report'});assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 }
});
test('agent search likes show one credit and button, keyboard and swipe cannot consume an unaffordable candidate',async()=>{
 const raw=accountFixture(raw=>{raw.users.find(user=>user.id==='me').accountType='agent';raw.credits=1;});const t=await setup({initialRaw:raw});assertDockCost(t.document.getElementById('app').innerHTML,1);t.ui.openDetails();await settle();assertDockCost(t.document.getElementById('app').innerHTML,1);await t.click({action:'public-listing-back'});await settle();await t.click({action:'like'});assert.equal(t.model.getState().credits,0);await t.click({action:'close'});
 const before=t.model.getState(),candidate=t.model.feed()[0].id;await t.click({action:'like'});assert.match(t.document.getElementById('modal-root').innerHTML,/Kreditekre van szükséged/);assert.equal(t.model.feed()[0].id,candidate);assert.equal(t.model.getState().decisions.length,before.decisions.length);await t.click({action:'close'});
 await t.document.handlers.keydown({key:'ArrowRight',target:{closest:()=>null},preventDefault(){}});assert.match(t.document.getElementById('modal-root').innerHTML,/Kreditekre van szükséged/);await t.click({action:'close'});
 const card=t.document.getElementById('candidate'),target={closest:selector=>selector==='#candidate'?card:null};t.document.handlers.pointerdown({target,clientX:0,clientY:0,pointerId:7});t.document.handlers.pointermove({clientX:130,clientY:3,pointerId:7});await t.document.handlers.pointerup({clientX:130,clientY:3,pointerId:7});assert.match(t.document.getElementById('modal-root').innerHTML,/Kreditekre van szükséged/);assert.equal(t.model.feed()[0].id,candidate);assert.equal(t.model.getState().credits,0);assert.equal(t.model.getState().ledger.length,before.ledger.length);await t.click({action:'close'});await t.click({action:'pass'});assert.notEqual(t.model.feed()[0]?.id,candidate);assert.equal(t.model.getState().credits,0);
});

function incomingFixture(type='private') {return accountFixture(raw=>{
 raw.users.find(user=>user.id==='me').accountType=type;raw.matches=[];raw.reports=[];
 // Keep the incoming-action target distinct from the best-value discovery card.
 raw.properties.find(item=>item.id==='p2').area=50;
 const received=(id,actorKind,actorId,propertyId,searchId)=>({id,actorKind,actorId,propertyId,searchId,liked:true,createdAt:new Date(Date.now()-86400000).toISOString()});
 raw.decisions=[received('in-p1','property','p1','p1','own-s1'),received('in-p2','property','p2','p2','own-s1'),received('in-p4','property','p4','p4','own-s2'),received('in-s1','search','s1','own-p1','s1')];
 const second=raw.searches.find(search=>search.id==='own-s2');Object.assign(second,{locationIds:['district:Budapest:13'],city:'Budapest',districts:['XIII.']});
});}
test('Kedveltek uses the active profile and reciprocal actions target the chosen pair instead of the discovery first card',async()=>{
 const t=await setup({initialRaw:incomingFixture()});await t.click({page:'incoming'});let html=t.document.getElementById('app').innerHTML;assert.match(html,/Kapcsolatfelvételi kérelmek/);assert.match(html,/incoming-card/);assert.match(html,/data-id="p1"/);assert.match(html,/data-id="p2"/);assert.doesNotMatch(html,/peter@example.hu|eszter@example.hu|\+36 30/);
 const before=t.model.getState();assert.equal(t.model.feed()[0].id,'p1');await t.click({action:'incoming-details',kind:'property',id:'p2'});await settle();assert.match(t.ctx.location.pathname,/^\/ingatlan\//);assert.match(t.document.getElementById('app').innerHTML,/Zöldre néző otthon/);assert.equal(t.document.getElementById('modal-root').innerHTML,'');await t.click({action:'public-listing-back'});await settle();assert.equal(t.ctx.location.hash,'#incoming');
 await t.click({action:'incoming-like',kind:'property',id:'p2'});assert.equal(t.model.getState().credits,before.credits);assert.ok(t.model.getState().decisions.some(decision=>decision.actorKind==='search'&&decision.propertyId==='p2'&&decision.liked));assert.equal(t.model.getState().decisions.some(decision=>decision.actorKind==='search'&&decision.propertyId==='p1'),false);assert.match(t.document.getElementById('modal-root').innerHTML,/Kölcsönös az érdeklődés/);assert.notEqual(t.document.getElementById('toast').textContent,interestHelpers.INTEREST_SENT_MESSAGE);await t.click({action:'close'});assert.doesNotMatch(t.document.getElementById('app').innerHTML,/incoming-card\b[^>]*data-id="p2"/);assert.equal(t.model.incomingLikes().items.some(item=>item.id==='p2'),false);assert.ok(t.model.matches().some(match=>match.propertyId==='p2'&&match.searchId==='own-s1'));await t.click({page:'matches'});assert.match(t.document.getElementById('app').innerHTML,/Zöldre néző otthon/);await t.click({page:'incoming'});
 await t.click({action:'incoming-pass',kind:'property',id:'p1'});html=t.document.getElementById('app').innerHTML;assert.match(html,/Elutasított kérelmek/);assert.match(html,/is-rejected/);assert.equal(t.model.incomingLikes().items.some(item=>item.id==='p1'&&item.status==='rejected'),true);assert.ok(t.model.getState().decisions.some(decision=>decision.actorKind==='search'&&decision.propertyId==='p1'&&!decision.liked));
 await t.click({action:'activate-one',kind:'search',id:'own-s2'});assert.equal(t.ctx.location.hash,'#incoming');assert.match(t.document.getElementById('app').innerHTML,/data-id="p4"/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/incoming-card\b[^>]*data-id="p1"/);
 await t.click({action:'activate-one',kind:'property',id:'own-p1'});assert.match(t.document.getElementById('app').innerHTML,/incoming-card\b[^>]*data-id="s1"/);await t.click({action:'incoming-like',kind:'search',id:'s1'});assert.equal(t.model.getState().credits,before.credits-2);assert.match(t.document.getElementById('modal-root').innerHTML,/Kölcsönös az érdeklődés/);assert.notEqual(t.document.getElementById('toast').textContent,interestHelpers.INTEREST_SENT_MESSAGE);
});
test('incoming requests adapt their heading and show relevance, area and rooms without search focus',async()=>{
 const raw=incomingFixture();Object.assign(raw.searches.find(item=>item.id==='s1'),{minArea:55,maxArea:95,minRooms:2,maxRooms:4});raw.properties.find(item=>item.id==='p2').price=200;
 const t=await setup({initialRaw:raw});await t.click({page:'incoming'});let html=t.document.getElementById('app').innerHTML;
 assert.match(html,/<h1>Akiknek lehet számodra megfelelő ingatlanuk<\/h1>/);assert.doesNotMatch(html,/Az aktív ingatlanod vagy keresésed iránt érdeklődők egy helyen\.|class="specialization"/);
 const received=t.model.incomingLikes().items;assert.ok(received.some(item=>item.score===100));assert.ok(received.some(item=>item.score<100));assert.equal((html.match(/class="tag incoming-match-score/g)||[]).length,received.length);
 for(const item of received)assert.ok(html.includes(matchingPresentationHelpers.matchScoreTitle(item.score,'search')));
 const cards=[...html.matchAll(/<article\b[^>]*class="[^"]*\bincoming-card\b[^>]*>([\s\S]*?)<\/article>/g)];assert.equal(cards.length,received.length);for(const card of cards){assert.match(card[1],/connection-card-top[\s\S]*?owner-info[\s\S]*?incoming-match-score[\s\S]*?<h3/);assert.doesNotMatch(card[1],/data-action="report-account"/,'Reporting belongs to the full listing rather than pending request cards');assert.match(card[1],/data-action="incoming-like"/);assert.match(card[1],/data-action="incoming-pass"/);}
 await t.click({action:'activate-one',kind:'property',id:'own-p1'});html=t.document.getElementById('app').innerHTML;
 assert.match(html,/<h1>Akiknek tetszik az ingatlanod<\/h1>/);assert.match(html,/55–95 m²/);assert.match(html,/2–4 szoba/);assert.match(html,/incoming-match-score/);assert.doesNotMatch(html,/class="specialization"|%-ban fókuszált keresés|Az aktív ingatlanod vagy keresésed iránt érdeklődők egy helyen\./);
 const searchCards=[...html.matchAll(/<article\b[^>]*class="[^"]*\bconnection-card\b[^>]*>([\s\S]*?)<\/article>/g)];for(const card of searchCards){assert.match(card[1],/entity-search-cover"><h3 class="connection-search-title"><a class="listing-title-link incoming-title-link connection-search-title-link"[^>]*href="\/kereses\//);assert.doesNotMatch(card[1],/KERESÉS|entity-card-content[\s\S]*?<h3|connection-quick-actions|href="(?:tel:|mailto:)/);assert.match(card[1],/<button type="button" class="tag incoming-match-score[^>]*data-action="connection-score" data-kind="search"/);}
 await t.click({page:'properties'});const insights=t.document.getElementById('app').innerHTML.match(/<button[^>]*property-insights-button[\s\S]*?<\/button>/)?.[0];assert.ok(insights);const navInsights=t.document.getElementById('app').innerHTML.match(/<button[^>]*data-page="insights"[^>]*>[\s\S]*?<\/button>/)?.[0];assert.ok(navInsights);assert.equal(insights.match(/<svg[\s\S]*?<\/svg>/)?.[0],navInsights.match(/<svg[\s\S]*?<\/svg>/)?.[0],'Owned property statistics uses the same chart icon as its menu');
});

test('owned search cards use the discovery hierarchy and preserve private criteria and management actions',async()=>{
 const raw=accountFixture(raw=>{
  Object.assign(raw.searches.find(item=>item.id==='own-s1'),{title:'Lakást <keresek> & kertet',description:'Csendes otthon <b>fontos</b> részletekkel.',minPrice:0,maxPrice:80,publicMaxPrice:70,minArea:0,maxArea:null,minRooms:null,maxRooms:3,balcony:false,elevator:false});
  Object.assign(raw.searches.find(item=>item.id==='own-s2'),{description:'',minPrice:null,maxPrice:null,minArea:null,maxArea:null,minRooms:null,maxRooms:null});
 });
 const t=await setup({initialRaw:raw});await t.click({page:'searches'});const html=t.document.getElementById('app').innerHTML,cards=[...html.matchAll(/<article class="entity-card owned-search-card[^>]*[\s\S]*?<\/article>/g)].map(match=>match[0]);
 assert.equal(cards.length,2);assert.match(cards[0],/owned-search-card is-active/);assert.match(cards[0],/owned-search-active/);assert.doesNotMatch(cards[1],/owned-search-active| is-active/);
 assert.match(cards[0],/<div class="discovery-search-heading"><h3><a class="own-profile-link"[^>]*data-action="own-profile"[^>]*data-id="own-s1"/);assert.match(cards[0],/Lakást &lt;keresek&gt; &amp; kertet/);assert.match(cards[0],/<div class="price">0–80 M Ft<\/div>/,'The owner sees the actual private budget, including an explicit zero bound');assert.match(cards[0],/legalább 0 m²/);assert.match(cards[0],/legfeljebb 3 szoba/);
 assert.match(cards[0],/Csendes otthon &lt;b&gt;fontos&lt;\/b&gt; részletekkel\./);assert.doesNotMatch(cards[0],/Csendes otthon <b>|match-score|specialization|discovery-owner/);assert.match(cards[1],/<div class="price">Nincs megkötés<\/div>/);assert.doesNotMatch(cards[1],/seller-description|undefined|null/);
 for(const [index,id] of ['own-s1','own-s2'].entries()){
  const card=cards[index],footer=card.slice(card.indexOf('<footer class="owned-profile-actions">'));assert.match(card,/data-owned-profile-title=/);assert.ok(card.indexOf('owned-search-facts')<card.indexOf('owned-profile-actions'));
  for(const action of ['property-insights','activate-one','edit','delete'])assert.ok(footer.includes('data-action="'+action+'" data-kind="search" data-id="'+id+'"'));
  assert.ok(footer.indexOf('property-insights-button')<footer.indexOf('entity-actions'),'Statistics and other actions occupy the two footer rows');assert.match(footer,/>Felfedezés<\/button>/);assert.doesNotMatch(footer,/>Aktiválás<\/button>/);
 }
 const owned=t.model.getState().searches.find(item=>item.id==='own-s1');assert.equal(owned.minPrice,0);assert.equal(owned.maxPrice,80);assert.equal(owned.publicMaxPrice,70);assert.equal(owned.balcony,false);assert.equal(owned.elevator,false,'Rendering never rewrites false or optional criteria');
 await t.click({page:'properties'});const propertyHtml=t.document.getElementById('app').innerHTML;assert.doesNotMatch(propertyHtml,/owned-search-card/);assert.match(propertyHtml,/<footer class="owned-profile-actions">[\s\S]*?listing-pause-button[\s\S]*?property-insights-button[\s\S]*?entity-actions/);assert.match(propertyHtml,/<article class="entity-card" data-owned-profile-title=/);assert.match(propertyHtml,/<div class="entity-card-image"><img/);assert.match(propertyHtml,/<div class="entity-card-content">[\s\S]*?<h3><a class="own-profile-link"/);
});

test('owned profile header bells expose both subscription states without rereading the workspace',async()=>{
 for(const kind of ['property','search']){
  const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),owned=snapshot[kind==='property'?'properties':'searches'].find(row=>row.ownerId===snapshot.user.id&&!row.archived),writes=[];owned.discoveryAlertsEnabled=false;let reads=0;
  const ui=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>{reads++;return structuredClone(snapshot);},setDiscoveryAlerts:async(k,id,enabled)=>{writes.push({kind:k,id,enabled});return {kind:k,id,enabled};}}});
  await ui.click({page:kind==='property'?'properties':'searches'});const initialReads=reads;
  let html=ui.document.getElementById('app').innerHTML,card=[...html.matchAll(/<article class="entity-card[^>]*[\s\S]*?<\/article>/g)].map(match=>match[0]).find(markup=>markup.includes('data-id="'+owned.id+'"'));
  assert.ok(card);const headerEnd=card.indexOf('<div class="entity-card-content">');assert.ok(card.indexOf('owned-profile-alert')<headerEnd,'Notification preferences live in the header, above the body and management actions');
  assert.match(card,/owned-profile-alert is-disabled/);assert.match(card,/aria-label="Ajánlásértesítések bekapcsolása"/);assert.match(card,/aria-pressed="false"/);assert.doesNotMatch(card,/owned-profile-settings/);
  assert.match(html,new RegExp('data-action="new" data-kind="'+kind+'"[^>]*>[\\s\\S]*?Új '+(kind==='property'?'ingatlan':'keresés')+'<\\/button>'));assert.match(html,/page-heading owned-profiles-heading/);
  await ui.click({action:'discovery-alert-toggle',kind,id:owned.id,enabled:'true'});
  assert.deepEqual(writes,[{kind,id:owned.id,enabled:true}]);assert.equal(reads,initialReads,'Changing a profile notification preference does not reload the workspace');
  html=ui.document.getElementById('app').innerHTML;card=[...html.matchAll(/<article class="entity-card[^>]*[\s\S]*?<\/article>/g)].map(match=>match[0]).find(markup=>markup.includes('data-id="'+owned.id+'"'));
  assert.match(card,/owned-profile-alert is-enabled/);assert.match(card,/aria-pressed="true"/);assert.match(card,/aria-label="Ajánlásértesítések kikapcsolása"/);
  await ui.click({action:'discovery-alert-toggle',kind,id:owned.id,enabled:'false'});assert.equal(writes.at(-1).enabled,false);assert.equal(reads,initialReads);
 }
 const css=await fs.readFile(new URL('../dist/style.css',import.meta.url),'utf8');assert.match(css,/\.owned-profiles \.own-profile-link\{[^}]*text-decoration:underline/);assert.match(css,/\.owned-profile-alert\.is-disabled \.owned-profile-alert-icon::after/);
});
test('owned profile discovery actions open recommendations for both the current and another profile',async()=>{
 const raw=accountFixture(()=>{}),ui=await setup({initialRaw:raw});
 const activate=async(kind,id)=>{const target={dataset:{action:'activate-one',kind,id},closest:selector=>selector==='[data-page],[data-action]'?target:null};await ui.document.handlers.click({target,preventDefault(){}});};
 for(const id of ['own-s1','own-s2']){
  await ui.click({page:'searches'});await activate('search',id);assert.equal(ui.ctx.location.hash,'#discover');assert.equal(ui.model.getState().active.id,id);
 }
 await ui.click({page:'properties'});await activate('property','own-p1');assert.equal(ui.ctx.location.hash,'#discover');assert.equal(ui.model.getState().active.id,'own-p1');
});

test('matched search titles remain linked in their cover without duplicating the title in the card body',async()=>{
 const raw=incomingFixture();raw.searches.find(item=>item.id==='s1').title='Keresés <biztonságosan> & társ';const t=await setup({initialRaw:raw});await t.click({action:'activate-one',kind:'property',id:'own-p1'});await t.click({page:'incoming'});await t.click({action:'incoming-like',kind:'search',id:'s1'});await t.click({action:'close'});await t.click({page:'matches'});
 const html=t.document.getElementById('app').innerHTML,card=html.match(/<article\b[^>]*class="[^"]*\bmatched-listing-card\b[^>]*>([\s\S]*?)<\/article>/)?.[1];assert.ok(card);assert.match(card,/entity-search-cover"><h3 class="connection-search-title matched-listing-title"><a class="matched-listing-link connection-search-title-link"[^>]*href="\/kereses\//);assert.match(card,/Keresés &lt;biztonságosan&gt; &amp; társ<svg/);assert.doesNotMatch(card,/KERESÉS|entity-card-content[\s\S]*?<h3|entity-card-content[\s\S]*?Keresés &lt;/);assert.match(card,/connection-quick-actions/);assert.match(card,/data-action="connection-score" data-kind="search" data-id="s1" data-match-id=/);
});
test('connection score popups reuse incoming criteria for property and search cards without a read or a decision',async()=>{
 const raw=incomingFixture();raw.properties.find(item=>item.id==='p1').area=100000;raw.properties.find(item=>item.id==='p2').price=200;raw.properties.find(item=>item.id==='p2').title='Otthon <kerttel> & nyugalommal';Object.assign(raw.searches.find(item=>item.id==='s1'),{maxPrice:987,publicMaxPrice:55,minArea:300});
 const t=await setup({initialRaw:raw});await t.click({page:'incoming'});let reads=0;t.model.getListingContext=()=>{reads++;throw new Error('Incoming already carries its evaluated criteria');};
 for(const activeKind of ['search','property']){
  if(activeKind==='property')await t.click({action:'activate-one',kind:'property',id:'own-p1'});
  const rows=t.model.incomingLikes().items;assert.ok(rows.length);
  for(const item of rows){
   const before=t.model.getState(),app=t.document.getElementById('app').innerHTML,route=t.ctx.location.hash;
   await t.click({action:'connection-score',kind:item.kind,id:item.id});const html=t.document.getElementById('modal-root').innerHTML;
   assert.match(html,/connection-score-title/);assert.equal(t.document.querySelector('.modal').getAttribute('aria-labelledby'),'connection-score-title');assert.equal(t.document.activeElement.id,'connection-score-title');
   assert.ok(html.includes(t.ui.matchingTags(item)),'The popup shares discovery comparison wording and perspective');assert.ok(html.includes(matchingPresentationHelpers.matchScoreTitle(item.score,activeKind)));
   assert.match(html,/Teljesülő feltételek/);if(item.isExact===false)assert.match(html,item.kind==='search'?/Nem teljesülő feltételek/:/Az elképzeléseidtől eltérő paraméterek/);
   assert.doesNotMatch(html,/data-action="(?:incoming-like|incoming-pass|open-chat|contact)"|mailto:|href="tel:|987/);
   assert.doesNotMatch(html,/Otthon &lt;kerttel&gt; &amp; nyugalommal|Otthon <kerttel>|incoming-title-link|match-comparison-summary/);
   assert.equal(t.ctx.location.hash,route);assert.equal(t.document.getElementById('app').innerHTML,app);assert.deepEqual(t.model.getState(),before);
   await t.document.handlers.keydown({key:'Escape',target:{closest:()=>null},preventDefault(){this.defaultPrevented=true;}});assert.equal(t.document.getElementById('modal-root').innerHTML,'');
  }
 }
 assert.equal(reads,0);
});
test('matched score popups load canonical criteria on demand for each perspective and preserve unread and credit state',async()=>{
 for(const seller of [false,true]){
  const t=await setup({initialRaw:seller?incomingFixture():undefined});
  if(seller){await t.click({action:'activate-one',kind:'property',id:'own-p1'});await t.click({page:'incoming'});await t.click({action:'incoming-like',kind:'search',id:'s1'});await t.click({action:'close'});}
  await t.click({page:'matches'});const row=t.model.matches({activeOnly:true})[0],kind=seller?'search':'property',item=row[kind],before=t.model.getState(),route=t.ctx.location.hash,app=t.document.getElementById('app').innerHTML,original=t.model.getListingContext,calls=[];
  t.model.getListingContext=async(requestedKind,key,options)=>{calls.push({kind:requestedKind,key,signal:options.signal});return original(requestedKind,key,options);};
  assert.equal(calls.length,0);await t.click({action:'connection-score',kind,id:item.id,matchId:row.id});const html=t.document.getElementById('modal-root').innerHTML,context=original(kind,item.publicListingKey);
  assert.equal(calls.length,1);assert.equal(calls[0].kind,kind);assert.equal(calls[0].key,item.publicListingKey);assert.equal(calls[0].signal.aborted,false);
  assert.ok(html.includes(t.ui.matchingTags(context.item)));assert.match(html,/Teljesülő feltételek/);assert.ok(html.includes(matchingPresentationHelpers.matchScoreTitle(context.item.score,seller?'property':'search')));assert.ok(!html.includes(item.title),'The shared popup does not repeat the listing title');assert.doesNotMatch(html,/Egyezési feltételek betöltése|data-action="(?:incoming-like|incoming-pass|open-chat|contact)"|mailto:|href="tel:/);
  assert.equal(t.ctx.location.hash,route);assert.equal(t.document.getElementById('app').innerHTML,app);assert.deepEqual(t.model.getState(),before);
  await t.click({action:'close'});assert.equal(calls[0].signal.aborted,true);
 }
});
test('a matched score response must identify the selected listing and active pair before its criteria can appear',async()=>{
 const t=await setup();await t.click({page:'matches'});const rows=t.model.matches({activeOnly:true}),item=rows[0].property,context=t.model.getListingContext('property',item.publicListingKey),before=t.model.getState();
 t.model.getListingContext=async()=>({...context,matchId:rows[1].id,item:{...context.item,score:37,matchDetails:[{key:'area',label:'Alapterület',expected:'Saját titkos elvárás',actual:'Másik párosítás adata',matches:false}]}});
 await t.click({action:'connection-score',kind:'property',id:item.id,matchId:rows[0].id});let html=t.document.getElementById('modal-root').innerHTML;assert.match(html,/connection-score-retry/);assert.doesNotMatch(html,/Másik párosítás adata|Saját titkos elvárás|37%/);
 const canonical={...context.item,score:37,isExact:false,matchDetails:[{key:'area',label:'Alapterület',expected:'Saját titkos elvárás',actual:'54 m²',matches:false},{key:'rooms',label:'Szobák',expected:'2 szoba',actual:'2 szoba',matches:true}]};
 t.model.getListingContext=async()=>({...context,item:canonical});await t.click({action:'connection-score-retry'});html=t.document.getElementById('modal-root').innerHTML;assert.equal(t.document.getElementById('connection-score-title').textContent,matchingPresentationHelpers.matchScoreTitle(37,'search'));assert.match(html,/54 m²/);assert.match(html,/Megfelelő szobaszám/);assert.doesNotMatch(html,/Saját titkos elvárás/);assert.deepEqual(t.model.getState(),before);
});
test('matched score reads expose retry and never substitute redacted card facts for unavailable comparison details',async()=>{
 const t=await setup({hosted:true,authenticated:true});await t.click({page:'matches'});const row=t.model.matches({activeOnly:true})[0],item=row.property,original=t.model.getListingContext,before=t.model.getState(),signals=[];let calls=0;
 t.model.getListingContext=async(kind,key,{signal})=>{signals.push(signal);if(++calls===1)throw new Error('Temporary service error');return original(kind,key);};
 await t.click({action:'connection-score',kind:'property',id:item.id,matchId:row.id});let html=t.document.getElementById('modal-root').innerHTML;
 assert.match(html,/role="alert"/);assert.match(html,/data-action="connection-score-retry"/);assert.doesNotMatch(html,/match-criterion|Temporary service error/);
 await t.click({action:'connection-score-retry'});html=t.document.getElementById('modal-root').innerHTML;assert.equal(calls,2);assert.equal(signals[0].aborted,true);assert.match(html,/match-criterion/);assert.doesNotMatch(html,/role="alert"|connection-score-retry/);assert.deepEqual(t.model.getState(),before);
});
test('closing or replacing a score dialog cancels its read and ignores late success and failure',async()=>{
 const t=await setup();await t.click({page:'matches'});const row=t.model.matches({activeOnly:true})[0],item=row.property,original=t.model.getListingContext,signals=[];let finish,fail;
 t.model.getListingContext=(kind,key,{signal})=>{signals.push(signal);return new Promise((resolve,reject)=>{finish=()=>resolve(original(kind,key));fail=()=>reject(new Error('Late error'));});};
 let loading=t.click({action:'connection-score',kind:'property',id:item.id,matchId:row.id});await settle();assert.match(t.document.getElementById('modal-root').innerHTML,/role="status"/);await t.click({action:'close'});assert.equal(signals[0].aborted,true);t.ui.openModal('<h2>Másik folyamat</h2>');const replacement=t.document.querySelector('.modal');finish();await loading;assert.equal(t.document.querySelector('.modal'),replacement);assert.match(t.document.getElementById('modal-root').innerHTML,/Másik folyamat/);
 t.ui.closeModal();loading=t.click({action:'connection-score',kind:'property',id:item.id,matchId:row.id});await settle();t.ui.openModal('<h2>Új párbeszéd</h2>');assert.equal(signals[1].aborted,true);const next=t.document.querySelector('.modal'),toast=t.document.getElementById('toast').textContent;fail();await loading;assert.equal(t.document.querySelector('.modal'),next);assert.equal(t.document.getElementById('toast').textContent,toast);
});
test('score requests are retired on route, active-profile and session changes',async()=>{
 for(const replacement of ['route','active','session']){
  const t=await setup({hosted:true,authenticated:true});await t.click({page:'matches'});const row=t.model.matches({activeOnly:true})[0],item=row.property,original=t.model.getListingContext,context=original('property',item.publicListingKey);let signal,finish;
  t.model.getListingContext=(_kind,_key,options)=>{signal=options.signal;return new Promise(resolve=>{finish=()=>resolve(context);});};
  const loading=t.click({action:'connection-score',kind:'property',id:item.id,matchId:row.id});await settle();
  if(replacement==='route'){t.ctx.location.hash='#settings';await t.ui.render({preserve:true});}
  if(replacement==='active')await t.click({action:'activate-one',kind:'search',id:'own-s2'});
  if(replacement==='session'){t.regionStorage.set('otthonra.api','replacement-session');await t.windowEvents.storage({key:'otthonra.api'});await settle();}
  assert.equal(signal.aborted,true,replacement+' cancels the comparison request');t.ui.openModal('<h2>Új munkafolyamat</h2>');const modal=t.document.querySelector('.modal');finish();await loading;assert.equal(t.document.querySelector('.modal'),modal);assert.match(t.document.getElementById('modal-root').innerHTML,/Új munkafolyamat/);
 }
});

test('the incoming navigation badge is visible outside its page and titles replace the redundant details button',async()=>{
 const t=await setup({initialRaw:incomingFixture()});
 const badgeCount=()=>t.document.getElementById('app').innerHTML.match(/id="incoming-nav-count"[^>]*>([^<]*)/)?.[1];
 assert.equal(badgeCount(),'2 új');assert.equal(t.document.getElementById('incoming-nav-count').hidden,false);
 await t.click({page:'incoming'});let html=t.document.getElementById('app').innerHTML;
 assert.match(html,/class="listing-title-link incoming-title-link"[^>]*href="\/ingatlan\//);
 assert.doesNotMatch(html,/<button[^>]*data-action="incoming-details"/);
 await t.click({action:'incoming-pass',kind:'property',id:'p1'});assert.equal(badgeCount(),'1 új');
 await t.click({action:'activate-one',kind:'search',id:'own-s2'});assert.equal(badgeCount(),'1 új');
 await t.click({action:'incoming-pass',kind:'property',id:'p4'});assert.equal(t.document.getElementById('incoming-nav-count').hidden,false);assert.equal(t.document.getElementById('incoming-nav-count').classList.contains('is-inactive'),true);assert.equal(badgeCount(),'2 új');
 await t.click({page:'settings'});assert.equal(t.document.getElementById('incoming-nav-count').hidden,false);assert.equal(t.document.getElementById('incoming-nav-count').classList.contains('is-inactive'),true);
});

test('incoming likes are free to inspect and agent reciprocity checks credit before changing the received pair',async()=>{
 const raw=incomingFixture('agent');raw.credits=0;const t=await setup({initialRaw:raw});await t.click({page:'incoming'});const before=t.model.getState();assert.equal(t.model.incomingLikes().items.length,1);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/incoming-card\b[^>]*data-id="p2"/);await t.click({action:'incoming-like',kind:'property',id:'p1'});assert.match(t.document.getElementById('modal-root').innerHTML,/Kreditekre van szükséged/);assert.deepEqual(t.model.getState(),before);await t.click({action:'close'});
 t.model.buyDemoCredits(1);await t.ui.render();await t.click({action:'incoming-like',kind:'property',id:'p1'});assert.equal(t.model.getState().credits,0);assert.equal(t.model.getState().ledger.filter(entry=>entry.amount===-1).length,1);
});
test('automatic incoming pagination uses its stable cursor, coalesces reads and discards a late page after navigation',async()=>{
 const local=createModel({getItem:()=>JSON.stringify(incomingFixture()),setItem(){} }),all=local.incomingLikes().items,calls=[],active=local.getState().active,snapshotAt=new Date().toISOString();let release,signal;
 const more=new Promise(resolve=>{release=resolve;}),first={active,items:[all[0]],total:2,offset:0,limit:1,hasMore:true,nextCursor:'fixture-next-incoming',snapshotAt,likeCost:0};
 const t=await setup({hosted:true,authenticated:true,hash:'#incoming',apiOverrides:{getState:()=>local.getState(),incomingLikes:async options=>{calls.push(options);if(options.cursor){signal=options.signal;return more;}return first;}}});
 assert.ok(t.document.getElementById('incoming-scroll-sentinel'));assert.doesNotMatch(t.document.getElementById('app').innerHTML,/data-action="incoming-more"/);assert.equal(calls.length,1);const loading=t.ui.loadMoreIncoming();await settle();await t.ui.loadMoreIncoming();assert.equal(calls.length,2,'A second request cannot race the pending continuation');assert.equal(calls[1].cursor,first.nextCursor);assert.equal(calls[1].limit,1);await t.click({page:'settings'});assert.equal(signal.aborted,true);release({...first,items:[all[1]],offset:1,hasMore:false,nextCursor:null});await loading;assert.equal(t.ctx.location.hash,'#settings');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/incoming-feed/);
 const appended=await setup({hosted:true,authenticated:true,hash:'#incoming',apiOverrides:{getState:()=>local.getState(),incomingLikes:options=>options.cursor?{...first,items:[all[0],all[1]],offset:1,hasMore:false,nextCursor:null}:first}});await appended.ui.loadMoreIncoming();const html=appended.document.getElementById('app').innerHTML;assert.equal((html.match(/class="entity-card incoming-card\b[^"]*"/g)||[]).length,2);assert.equal(appended.document.getElementById('incoming-scroll-sentinel').hidden,true,'The final page retires its scrolling sentinel');
});


test('a mismatched first matched-page envelope cannot adopt the accompanying account snapshot',async()=>{
 const baseline=createModel({getItem:()=>null,setItem(){} }).getState();let mismatched=false,pageReads=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:()=>mismatched?{...structuredClone(baseline),credits:987,user:{...baseline.user,firstName:'UNTRUSTED-PAGED-SNAPSHOT'}}:structuredClone(baseline),matchesPage:()=>{pageReads++;return {active:{kind:'property',id:'own-p1'},items:[],total:0,hasMore:false,nextCursor:null,snapshotAt:new Date().toISOString()};}}});
 const before=t.ui.getModelState(),counts=JSON.stringify(before.profileActivity);mismatched=true;await t.click({page:'matches'});assert.equal(pageReads,1);assert.equal(t.ui.getModelState().credits,before.credits,'Invalid page metadata is rejected before adopting an accompanying balance');assert.equal(t.ui.getModelState().user.firstName,before.user.firstName);assert.equal(JSON.stringify(t.ui.getModelState().profileActivity),counts);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/UNTRUSTED-PAGED-SNAPSHOT|987/);
});

test('automatic matched pagination coalesces its cursor read and fences late pages after route or profile changes',async context=>{
 for(const fence of ['route','profile'])await context.test(fence,async()=>{
  const local=createModel({getItem:()=>null,setItem(){} }),active=local.getState().active,all=local.matches({activeOnly:true}),calls=[],snapshotAt=new Date().toISOString();let finish,signal;const pending=new Promise(resolve=>{finish=resolve;});
  const first={active,items:[all[0]],total:all.length,limit:1,hasMore:true,nextCursor:'fixture-match-continuation',snapshotAt};
  const t=await setup({hosted:true,authenticated:true,hash:'#matches',apiOverrides:{getState:()=>local.getState(),activate:(kind,id)=>local.activate(kind,id),matches:()=>{throw new Error('The match card list must not request the unbounded legacy projection');},matchesPage:options=>{calls.push(options);if(options.cursor){signal=options.signal;return pending;}return local.getState().active.id===active.id?first:{...first,active:local.getState().active,items:[],total:0,hasMore:false,nextCursor:null};}}});
  assert.ok(t.document.getElementById('matches-scroll-sentinel'));assert.equal(calls.length,1);const loading=t.ui.loadMoreMatches();await settle();await t.ui.loadMoreMatches();assert.equal(calls.length,2);assert.equal(calls[1].cursor,first.nextCursor);assert.equal(calls[1].limit,1);
  if(fence==='route')await t.click({page:'settings'});else await t.click({action:'activate-one',kind:'property',id:'own-p1',activationPage:'matches'});assert.equal(signal.aborted,true,'Retiring the page cancels its bounded read');const before=[...t.ui.getMatches()].map(row=>row.id);finish({...first,items:all.slice(1),hasMore:false,nextCursor:null});await loading;assert.deepEqual([...t.ui.getMatches()].map(row=>row.id),before,'A delayed cursor cannot append cards into another route or profile');assert.equal(t.ctx.location.hash,fence==='route'?'#settings':'#matches');
 });
});

test('incoming expiry preserves grey title-only history, urgent deadlines and NEW labels until the next visit',async()=>{
 const local=createModel({getItem:()=>JSON.stringify(incomingFixture()),setItem(){} }),snapshot=local.getState(),active=snapshot.active,rows=local.incomingLikes().items,at=new Date().toISOString(),items=[{...rows[0],expiresAt:new Date(Date.now()+12*3600000).toISOString(),isExpired:false,incomingSeenAt:null},{...rows[1],expiresAt:new Date(Date.now()-86400000).toISOString(),isExpired:true,incomingSeenAt:null}];let receipts=0,decisionWrites=0;
 for(const row of snapshot.profileActivity){row.unseenIncomingLikeCount=0;row.pendingIncomingLikeCount=row.id===active.id?2:0;}snapshot.profileActivity.find(row=>row.id===active.id).unseenIncomingLikeCount=1;
 const t=await setup({hosted:true,authenticated:true,hash:'#incoming',captureAnimationFrames:true,apiOverrides:{getState:()=>structuredClone(snapshot),decide:()=>{decisionWrites++;throw new Error('An expired inbox card cannot submit a decision');},incomingLikes:()=>({active,items:structuredClone(items),total:2,offset:0,limit:50,hasMore:false,nextCursor:null,snapshotAt:at}),markIncomingLikesSeen:(kind,id,ids)=>{receipts++;for(const row of items)if(ids.includes(row.incomingDecisionId))row.incomingSeenAt=at;snapshot.profileActivity.find(row=>row.id===active.id).unseenIncomingLikeCount=0;return {items:ids.map(id=>({id,seenAt:at})),activity:{kind,id,unseenIncomingLikeCount:0}};}}});
 let html=t.document.getElementById('app').innerHTML;assert.ok(html.indexOf('id="activity-profile-overview"')>html.indexOf('class="page-heading"'),'The activity overview sits below the section title');assert.match(html,/incoming-expiry-label is-urgent/);assert.match(html,/Lejárt kérelmek/);const expired=html.match(/<article\b[^>]*class="[^"]*is-expired[^"]*"[^>]*>[\s\S]*?<\/article>/)?.[0];assert.ok(expired);assert.match(expired,/expired-owner"/);assert.doesNotMatch(expired,/expired-owner" inert/);assert.match(expired,/data-action="public-listing-contact-info"/);assert.equal((expired.match(/<button[^>]*data-action="incoming-(?:like|pass)"[^>]*disabled/g)||[]).length,2,'Expired reply controls stay disabled');assert.match(expired,/<button[^>]*data-action="connection-score"[^>]*disabled/);assert.match(expired,/href="\/ingatlan\//);assert.equal((html.match(/activity-new-label/g)||[]).length,2);
 const beforeExpired=t.model.getState();await t.click({action:'incoming-like',kind:items[1].kind,id:items[1].id});await t.click({action:'incoming-pass',kind:items[1].kind,id:items[1].id});assert.deepEqual(t.model.getState(),beforeExpired,'Even a forged direct expired-card action cannot record a reply or spend credits');assert.equal(decisionWrites,0);t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(receipts,1);assert.equal(t.ui.getModelState().profileActivity.find(row=>row.id===active.id).pendingIncomingLikeCount,2);assert.equal(t.ui.getModelState().profileActivity.find(row=>row.id===active.id).unseenIncomingLikeCount,0);assert.equal((t.document.getElementById('app').innerHTML.match(/activity-new-label/g)||[]).length,2,'Immediate durable receipts do not erase visit-scoped NEW labels');
 await t.click({page:'settings'});await t.click({page:'incoming'});html=t.document.getElementById('app').innerHTML;assert.equal((html.match(/activity-new-label/g)||[]).length,0);t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(receipts,1);assert.equal(snapshot.credits,local.getState().credits);assert.deepEqual(snapshot.decisions,local.getState().decisions);
});

test('incoming view offers direct partial replies while absent profiles and incompatible pairs stay nonactionable',async()=>{
 const empty=createModel({getItem:()=>null,setItem:()=>{}}).getState();empty.active={kind:'search',id:null};const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:()=>empty,incomingLikes:()=>({active:null,items:[],total:0,offset:0,limit:50,hasMore:false,likeCost:0})}});await t.click({page:'incoming'});assert.match(t.document.getElementById('app').innerHTML,/Válassz aktív profilt/);
 const raw=incomingFixture();raw.properties.find(item=>item.id==='p1').area=999;const partial=await setup({initialRaw:raw});await partial.click({page:'incoming'});assert.match(partial.document.getElementById('app').innerHTML,/Részleges egyezés/);assert.doesNotMatch(partial.document.getElementById('app').innerHTML,/engedélyezd a részleges egyezéseket|data-action="approximate-accept"/);assert.match(partial.document.getElementById('app').innerHTML,/data-action="incoming-like" data-kind="property" data-id="p1"/);const before=partial.model.getState();await partial.click({action:'incoming-like',kind:'property',id:'p1'});assert.equal(partial.model.getState().credits,before.credits);assert.ok(partial.model.getState().decisions.some(decision=>decision.actorKind==='search'&&decision.propertyId==='p1'&&decision.liked));assert.equal(partial.model.incomingLikes().items.some(item=>item.id==='p1'),false);
 const wrongType=incomingFixture();wrongType.properties.find(item=>item.id==='p1').type='Ház';const incompatible=await setup({initialRaw:wrongType});await incompatible.click({page:'incoming'});const deniedCard=incompatible.document.getElementById('app').innerHTML.match(/<article\b[^>]*class="entity-card incoming-card\b[^>]*data-id="p1"[^>]*>([\s\S]*?)<\/article>/)?.[1];assert.ok(deniedCard);assert.doesNotMatch(deniedCard,/data-action="incoming-like"|data-action="incoming-pass"/);const unchanged=incompatible.model.getState();await incompatible.click({action:'incoming-like',kind:'property',id:'p1'});assert.deepEqual(incompatible.model.getState(),unchanged);
});

test('hosted root is a public demand-focused landing with independent login and registration routes',async()=>{
 const t=await setup({hosted:true,hash:''}),html=t.document.getElementById('app').innerHTML;
 for(const audience of ['seller','buyer'])for(const {title,copy} of campaignHelpers.campaignBenefits(audience)){assert.ok(html.includes(title));assert.ok(html.includes(copy));}
 assert.match(html,/Hogyan működik\?/);assert.match(html,/Nézd meg, ki kínál olyat, amit keresel, vagy ki keres olyat, amit kínálsz/);
 assert.match(html,/Unod a passzív várakozást és a kéretlen telefonokat\?/);assert.match(html,/Érd el a vevőidet egy kattintással!/);assert.doesNotMatch(html,/Tedd közzé a keresésed és maradj inkognitóban!/);assert.doesNotMatch(html,/id="landing-(?:demands|properties)-title"|id="landing-region"/);assert.ok(html.indexOf('landing-property-card')<html.indexOf('landing-search-form'),'Property teasers appear above the main search');assert.ok(html.indexOf('landing-search-form')<html.indexOf('landing-search-card'),'Search teasers appear below the main search');assert.ok(html.indexOf('landing-search-card')<html.indexOf('landing-seller-intro'),'The seller invitation follows the search-ad row');assert.match(html,/class="[^"]*\blanding-search-focus\b/);assert.match(html,/Megtalálom a vevőmet/);assert.doesNotMatch(html,/Megtalálom az otthonom|Lásd, mire van kereslet|Elérhetőségek csak kölcsönös érdeklődéskor|Eladó ingatlanod van\?|Te otthont keresel\?/);assert.match(html,/Illusztráció/);assert.match(html,/geojs.io\/privacy/);assert.ok(html.indexOf('landing-search-card')<html.indexOf('class="landing-how"'),'Both teaser rows precede the longer explanation');assert.doesNotMatch(html,/landing-region-status|landing-region-note|aria-describedby="landing-region-note"|Hozzávetőleges régió|Bármikor választhatsz másikat/);assert.equal(t.document.getElementById('hosted-auth-form'),null);assert.equal(t.getSelectedModel(),null);assert.doesNotMatch(html,/sidebar|api-email|Demó munkatér/);
 const header=html.match(/<nav id="landing-session-nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1];assert.ok(header);assert.match(header,/btn btn-orange landing-login/);assert.match(header,/data-mode="login"/);assert.doesNotMatch(header,/data-mode="register"|Regisztráció/);assert.doesNotMatch(html,/data-action="auth-mode" data-mode="register"/);assert.match(html,/<div id="landing-final-action"><button class="btn btn-orange" data-action="auth-mode" data-mode="login">Bejelentkezés/);
 await t.click({action:'auth-mode',mode:'login'});assert.equal(t.ctx.location.hash,'#login');assert.equal(t.document.getElementById('f-name'),null);assert.ok(t.document.getElementById('hosted-auth-form'));assert.match(t.document.getElementById('app').innerHTML,/<button class="btn btn-orange btn-full"[^>]*data-mode="register">Új fiókot hozok létre<\/button>/);await t.click({action:'auth-mode',mode:'register'});assert.equal(t.ctx.location.hash,'#register');assert.ok(t.document.getElementById('f-name'));assert.match(t.document.getElementById('app').innerHTML,/<button class="btn btn-outline btn-full"[^>]*data-mode="login">Már van fiókom<\/button>/);await t.click({action:'landing'});assert.equal(t.ctx.location.hash,'#landing');assert.ok(t.document.getElementById('landing-location-input'));
});
test('local landing preview does not alter the saved demo workspace',async()=>{
 const t=await setup({hash:'#landing'}),before=t.model.getState();assert.ok(t.document.getElementById('landing-location-input'));assert.equal(t.document.getElementById('landing-region'),null);await t.click({page:'discover'});assert.match(t.document.getElementById('app').innerHTML,/A következő fejezeted/);assert.deepEqual(t.model.getState(),before);
});
test('signed-in landing replaces authentication and private profile details with a round discovery avatar',async()=>{
 const own=createModel({getItem:()=>null,setItem(){}}).getState();own.searches.find(item=>item.id===own.active.id).title='Saját <keresésem>';
 const t=await setup({hosted:true,authenticated:true,hash:'#landing',apiOverrides:{getState:async()=>own}});await settle();
 const html=t.document.getElementById('app').innerHTML;assert.match(html,/id="landing-discover"/);assert.doesNotMatch(html,/Aktív keresésed|Saját &lt;keresésem&gt;|55–85 M Ft|id="landing-active-profile"/);assert.doesNotMatch(html,/data-action="auth-mode"|Csatlakozom az Otthonrához|Már van fiókom/);assert.doesNotMatch(html,new RegExp(own.user.email.replaceAll('.','\\.')));assert.ok(t.document.getElementById('landing-location-input'));
 const header=html.match(/<header class="landing-header">([\s\S]*?)<\/header>/)?.[1];assert.match(header,/id="landing-discover"[^>]*class="avatar landing-session-avatar"/);assert.equal((header.match(/id="landing-discover"/g)||[]).length,1);
 const discovery=t.document.getElementById('landing-discover');assert.equal(discovery.getAttribute('href'),'#discover');assert.equal(discovery.getAttribute('aria-label'),'Felfedezés megnyitása');discovery.focus();await t.windowEvents.focus({type:'focus'});assert.equal(t.document.getElementById('landing-discover'),discovery,'A resume refresh keeps an unchanged, focused avatar mounted');
 await t.click({page:'discover'});assert.equal(t.ctx.location.hash,'#discover');assert.match(t.document.getElementById('app').innerHTML,/A következő fejezeted/);
});
test('signed-in landing keeps the discovery avatar with active, archived and absent profiles',async()=>{
 const own=createModel({getItem:()=>null,setItem(){}}).getState();own.active={kind:'property',id:own.properties[0].id};own.properties[0].title='Aktív eladó otthon';
 const t=await setup({hosted:true,authenticated:true,hash:'#landing',apiOverrides:{getState:async()=>own}});await settle();let html=t.document.getElementById('app').innerHTML;assert.match(html,/landing-session-avatar/);assert.doesNotMatch(html,/Aktív ingatlanod|Aktív eladó otthon|67,9 M Ft/);
 own.properties[0].archived=true;await t.windowEvents.focus({type:'focus'});html=t.document.getElementById('app').innerHTML;assert.match(html,/landing-session-avatar/);assert.doesNotMatch(html,/Nincs aktív profilod|Profil kiválasztása|Aktív eladó otthon|data-action="auth-mode"/);
 own.active=null;await t.windowEvents.focus({type:'focus'});assert.match(t.document.getElementById('app').innerHTML,/landing-session-avatar/);
});
test('landing displays the cached account avatar while background refresh preserves the location input',async()=>{
 const t=await setup({hosted:true,authenticated:true}),own=await t.model.getState(),active=own.searches.find(item=>item.id===own.active.id);let release;
 t.model.getState=()=>new Promise(resolve=>{release=resolve;});const opening=t.click({action:'landing'});await settle();
 assert.match(t.document.getElementById('app').innerHTML,/landing-session-avatar/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,new RegExp(active.title));await opening;
 const input=t.document.getElementById('landing-location-input');input.value='Keresés közben';input.handlers.input();
 active.title='Frissített aktív keresés';release(own);await settle();assert.equal(t.document.getElementById('landing-location-input'),input);assert.equal(input.value,'Keresés közben');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Frissített aktív keresés/);assert.match(t.document.getElementById('app').innerHTML,/landing-session-avatar/);
});
test('a slow initial landing session read leaves the public search usable and keeps selected places',async()=>{
 const own=createModel({getItem:()=>null,setItem(){}}).getState();let release;const waiting=new Promise(resolve=>{release=resolve;});
 const t=await setup({hosted:true,authenticated:true,hash:'#landing',captureTimers:true,apiOverrides:{getState:()=>waiting}});assert.match(t.document.getElementById('app').innerHTML,/landing-session-avatar/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Aktív profil betöltése/);assert.ok(t.document.getElementById('landing-location-input'));assert.equal(t.document.getElementById('landing-region'),null);
 const input=t.document.getElementById('landing-location-input');input.value='Debrecen';input.handlers.input();await t.runNextTimer();await settle();const list=t.document.getElementById('landing-location-options'),target={dataset:{locationId:'city:Debrecen'},closest:()=>target};list.handlers.click({target});input.value='következő helyszín';input.handlers.input();
 release(own);await settle();assert.equal(t.document.getElementById('landing-location-input'),input);assert.equal(input.value,'következő helyszín');assert.match(t.document.getElementById('landing-location-chips').innerHTML,/Debrecen/);assert.match(t.document.getElementById('app').innerHTML,/landing-session-avatar/);
});
test('landing observes another-tab login and logout without rebuilding an edited public search',async()=>{
 const own=createModel({getItem:()=>null,setItem(){}}).getState(),t=await setup({hosted:true,hash:'#landing'}),input=t.document.getElementById('landing-location-input');input.value='megmaradó szöveg';input.handlers.input();
 const adapter={mode:'api',getState:async()=>own};t.ctx.getModel=()=>adapter;t.regionStorage.set('otthonra.api','another-tab-token');await t.windowEvents.storage({type:'storage',key:'otthonra.api'});await settle();assert.match(t.document.getElementById('app').innerHTML,/landing-session-avatar/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/data-action="auth-mode"/);assert.equal(t.document.getElementById('landing-location-input'),input);
 t.ctx.getModel=()=>null;t.regionStorage.delete('otthonra.api');await t.windowEvents.storage({type:'storage',key:'otthonra.api'});await settle();const html=t.document.getElementById('app').innerHTML;assert.match(html,/Bejelentkezés/);assert.doesNotMatch(html,/landing-session-avatar/);assert.equal(t.document.getElementById('landing-location-input'),input);assert.equal(input.value,'megmaradó szöveg');
});
test('late landing session responses cannot reveal a previous account or replace another route',async()=>{
 const own=createModel({getItem:()=>null,setItem(){}}).getState();own.searches.find(item=>item.id===own.active.id).title='Előző fiók privát keresése';let release;const waiting=new Promise(resolve=>{release=resolve;});
 const t=await setup({hosted:true,authenticated:true,hash:'#landing',regionStorage:{'otthonra.api':'old-token'},apiOverrides:{getState:()=>waiting}});
 t.ctx.getModel=()=>null;t.regionStorage.delete('otthonra.api');await t.windowEvents.storage({type:'storage',key:'otthonra.api'});release(own);await settle();assert.match(t.document.getElementById('app').innerHTML,/Bejelentkezés/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Előző fiók privát keresése/);
 let releaseOther;const other=await setup({hosted:true,authenticated:true,hash:'#landing',apiOverrides:{getState:()=>new Promise(resolve=>{releaseOther=resolve;})}});await other.click({action:'landing-map'});const input=other.document.getElementById('landing-location-input');input.value='térképen szerkesztve';releaseOther(own);await settle();assert.equal(other.ctx.location.hash,'#map-search');assert.equal(other.document.getElementById('landing-location-input'),input);assert.equal(input.value,'térképen szerkesztve');assert.doesNotMatch(other.document.getElementById('app').innerHTML,/Előző fiók privát keresése/);
});
test('an expired landing session becomes anonymous without redirecting away from its public search',async()=>{
 const t=await setup({hosted:true,authenticated:true,hash:'#landing',apiOverrides:{getState:async()=>{const error=new Error('Lejárt');error.status=401;throw error;}}});await settle();assert.equal(t.ctx.location.hash,'#landing');assert.equal(t.disconnected.length,1);assert.match(t.document.getElementById('app').innerHTML,/Bejelentkezés/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Aktív keresésed/);assert.ok(t.document.getElementById('landing-location-input'));
});
test('native hash navigation restarts a canceled landing session read and resolves its active profile',async()=>{
 const t=await setup({hosted:true,authenticated:true,dispatchHashChanges:true}),own=await t.model.getState(),reads=[];own.searches.find(item=>item.id===own.active.id).title='Hashváltás után friss profil';
 t.model.getState=()=>new Promise(resolve=>{reads.push(resolve);});await t.click({action:'landing'});await settle();assert.ok(reads.length>0);
 for(const resolve of reads)resolve(own);await settle();assert.equal(t.ctx.location.hash,'#landing');assert.match(t.document.getElementById('app').innerHTML,/landing-session-avatar/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Hashváltás után friss profil/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Aktív profil betöltése/);
});
test('landing balances smaller regional selections and handles an empty side without inventing teaser cards',async()=>{
 for(const [searchCount,propertyCount,expectedSearches,expectedProperties]of [[2,3,2,3],[3,2,3,2],[0,3,0,3],[3,0,3,0]]){
  const data=landingFixture();data.searches=Array.from({length:searchCount},(_,index)=>({...data.searches[0],key:'limited-s-'+index,sourceKey:'search-'+index}));data.properties=Array.from({length:propertyCount},(_,index)=>({...data.properties[0],key:'limited-p-'+index,sourceKey:'property-'+index}));const t=await setup({hosted:true,hash:'#landing',fetchLanding:async()=>data}),html=t.document.getElementById('app').innerHTML;
  for(const kind of ['search','property'])assert.equal((html.match(new RegExp('class="landing-'+kind+'-card(?:\\s[^"]*)?"','g'))||[]).length,kind==='search'?expectedSearches:expectedProperties,'Each side independently fills its responsive row without inventing opposite listings');
 }
});
test('landing uses public structured teaser fields only, escapes markup and bounds demand and property cards',async()=>{
 const data=landingFixture();data.searches=Array.from({length:22},(_,i)=>({...data.searches[0],key:'s'+i,sourceKey:'search-'+i,title:'Lakást & kertet <keresnek>',description:'hidden@example.hu',ownerId:'secret-owner',ownerName:'Titkos Név'}));data.properties=Array.from({length:22},(_,i)=>({...data.properties[0],key:'p'+i,sourceKey:'property-'+i,title:'Eladó <lakás>',address:'Titkos utca 42.',images:['https://images.example.test/photo.jpg?size=1&view=2','javascript:alert(1)'],ownerEmail:'hidden@example.hu'}));
 const t=await setup({hosted:true,hash:'',fetchLanding:async()=>data}),html=t.document.getElementById('app').innerHTML;assert.equal((html.match(/class="landing-search-card(?:\s[^"]*)?"/g)||[]).length,5);assert.equal((html.match(/class="landing-property-card(?:\s[^"]*)?"/g)||[]).length,5);assert.match(html,/Lakást &amp; kertet/);assert.match(html,/https:\/\/images.example.test\/photo.jpg\?size=1&amp;view=2/);assert.doesNotMatch(html,/hidden@example|secret-owner|Titkos|javascript:|<keresnek>/);assert.doesNotMatch(source,/navigator\s*\.\s*geolocation|watchPosition|getCurrentPosition/);
});

test('homepage carousels keep search and draft DOM stable and dispose on navigation',async()=>{
 const fixture=landingFixture();for(const kind of ['searches','properties'])fixture[kind]=Array.from({length:9},(_,index)=>({...fixture[kind][0],key:kind+index,sourceKey:kind+index,title:'Egyedi hirdetés '+index}));
 const t=await setup({hosted:true,hash:'#landing',fetchLanding:async()=>fixture}),input=t.document.getElementById('landing-location-input'),form=t.document.getElementById('landing-search-form'),first=t.document.getElementById('landing-search-cards').innerHTML,requests=t.landingCalls.length;
 const carousel=t.carouselMounts.filter(value=>!value.destroyed).find(value=>value.config.kind==='search');assert.ok(carousel);
 input.value='Tovább gépelek';input.handlers.input();input.focus();const stored=[...t.regionStorage];
 assert.equal(carousel.advance(),true);assert.notEqual(t.document.getElementById('landing-search-cards').innerHTML,first);assert.equal(t.document.getElementById('landing-location-input'),input);assert.equal(t.document.getElementById('landing-search-form'),form);assert.equal(input.value,'Tovább gépelek');assert.equal(t.document.activeElement,input);assert.equal(t.landingCalls.length,requests);assert.deepEqual([...t.regionStorage],stored);
 t.document.visibilityState='hidden';const paused=t.document.getElementById('landing-search-cards').innerHTML;assert.equal(carousel.advance(),false);assert.equal(t.document.getElementById('landing-search-cards').innerHTML,paused);t.document.visibilityState='visible';
 await t.click({action:'auth-mode',mode:'login'});assert.equal(carousel.destroyed,true);assert.equal(carousel.config.isCurrent(),false);assert.equal(carousel.advance(),false);assert.ok(t.document.getElementById('hosted-auth-form'));assert.equal(t.landingCalls.length,requests);
});
test('listing entry overlays preserve live homepage carousels and picker bindings until actual navigation',async context=>{
 for(const authenticated of [false,true])await context.test(authenticated?'signed in':'anonymous',async()=>{
  const fixture=landingFixture();for(const [collection,kind]of [['searches','search'],['properties','property']])fixture[collection]=Array.from({length:8},(_,index)=>({...fixture[collection][0],key:collection+index,sourceKey:publicSourceKey(kind,String(index+1)),title:'Egyedi hirdetés '+index}));
  const t=await setup({hosted:true,authenticated,hash:'#landing',...(authenticated?{regionStorage:{'otthonra.api':'test-session'}}:{}),fetchLanding:async()=>fixture}),input=t.document.getElementById('landing-location-input'),form=t.document.getElementById('landing-search-form'),controllers=t.carouselMounts.filter(value=>!value.destroyed),search=controllers.find(value=>value.config.kind==='search'),property=controllers.find(value=>value.config.kind==='property');
  assert.ok(search&&property);assert.equal(search.advance(),true);input.value='Folytatom a keresést';input.handlers.input();input.focus();
  const current=search.getState().current.sourceKey,index=search.getState().index,markup=t.document.getElementById('landing-search-cards').innerHTML,requests=t.landingCalls.length,bindings=t.document.listeners.get('pointerdown').map(listener=>listener.handler);
  await t.click({action:'onboarding-start',kind:'property',source:current});await settle();
  assert.ok(t.document.querySelector('.modal')?.classList.contains('listing-entry-dialog'));
  assert.equal(search.destroyed,false,'Opening a source-choice overlay must not destroy its still-mounted carousel');assert.equal(property.destroyed,false);assert.equal(search.config.isCurrent(),true);assert.equal(search.config.canAutoAdvance(),false,'The mounted carousel is paused while its overlay is open');
  assert.equal(t.document.getElementById('landing-location-input'),input);assert.equal(t.document.getElementById('landing-search-form'),form);assert.deepEqual(t.document.listeners.get('pointerdown').map(listener=>listener.handler),bindings,'The same background picker listeners remain installed');
  await t.click({action:'close'});await settle();
  assert.equal(t.document.querySelector('.modal'),null);assert.equal(search.config.canAutoAdvance(),true,'Closing the overlay permits automatic playback again');assert.equal(search.getState().index,index);assert.equal(search.getState().current.sourceKey,current);assert.equal(t.document.getElementById('landing-search-cards').innerHTML,markup);assert.equal(input.value,'Folytatom a keresést');assert.equal(t.carouselMounts.length,controllers.length,'The original carousel instances resume without rebuilding their buffers');assert.equal(t.landingCalls.length,requests);assert.equal(t.landingBatchCalls.length,0);
  assert.equal(search.advance(),true,'Manual navigation remains available after dismissal');assert.equal(property.advance(),true);assert.equal(t.document.getElementById('landing-search-form'),form);assert.equal(input.value,'Folytatom a keresést');
  await t.click({action:'auth-mode',mode:'login'});assert.ok(controllers.every(controller=>controller.destroyed),'Actual navigation still disposes every background carousel');assert.equal(search.config.isCurrent(),false);assert.equal(search.advance(),false);
 });
});
test('mobile carousels handle short catalogues independently and fence retired sessions',async()=>{
 const fixture=landingFixture();fixture.searches=Array.from({length:8},(_,index)=>({...fixture.searches[0],sourceKey:'search-'+index}));
 const t=await setup({hosted:true,mobile:true,hash:'#landing',fetchLanding:async()=>fixture}),search=t.document.getElementById('landing-search-cards'),property=t.document.getElementById('landing-property-cards');
 assert.equal((search.innerHTML.match(/<article/g)||[]).length,5);assert.equal((property.innerHTML.match(/<article/g)||[]).length,1);
 const mounts=t.carouselMounts.filter(value=>!value.destroyed),searchCarousel=mounts.find(value=>value.config.kind==='search'),propertyCarousel=mounts.find(value=>value.config.kind==='property');const properties=property.innerHTML;
 assert.equal(searchCarousel.advance(),true);assert.equal(propertyCarousel.advance(),false);assert.equal(property.innerHTML,properties);
 t.regionStorage.set('otthonra.api','different-session');assert.equal(searchCarousel.config.isCurrent(),false);assert.equal(searchCarousel.advance(),false);
});
test('homepage batches retain cursors per kind and cannot update a retired route',async()=>{
 let release;const inputs=[],t=await setup({hosted:true,hash:'#landing',fetchLandingBatch:async input=>{inputs.push(input);if(inputs.length===4)return await new Promise(resolve=>{release=resolve;});return {items:[],hasMore:true,nextCursor:input.kind+'-cursor-'+inputs.length};}}),mounts=t.carouselMounts.filter(value=>!value.destroyed),search=mounts.find(value=>value.config.kind==='search'),property=mounts.find(value=>value.config.kind==='property'),signal=new AbortController().signal;
 await search.config.loadNextBatch(signal);await search.config.loadNextBatch(signal);await property.config.loadNextBatch(signal);
 assert.deepEqual(inputs.map(({kind,cursor,limit})=>[kind,cursor,limit]),[['search',null,24],['search','search-cursor-1',24],['property',null,24]]);
 const pending=search.config.loadNextBatch(signal);await settle();await t.click({action:'auth-mode',mode:'login'});release({items:[],hasMore:false,nextCursor:null});await assert.rejects(pending,error=>error.name==='AbortError');assert.ok(t.document.getElementById('hosted-auth-form'));
});
test('homepage batches recover an expired continuation once without retrying unrelated failures',async()=>{
 const inputs=[],t=await setup({hosted:true,hash:'#landing',fetchLandingBatch:async input=>{inputs.push(input);if([2,4].includes(inputs.length)){const error=new Error('Continuation failure');error.status=inputs.length===2?400:503;throw error;}return {items:[],hasMore:true,nextCursor:'fresh-cursor'};}}),carousel=t.carouselMounts.filter(value=>!value.destroyed).find(value=>value.config.kind==='search'),signal=new AbortController().signal;
 await carousel.config.loadNextBatch(signal);await carousel.config.loadNextBatch(signal);assert.deepEqual(inputs.map(value=>value.cursor),[null,'fresh-cursor',null]);await assert.rejects(carousel.config.loadNextBatch(signal),error=>error.status===503);assert.equal(inputs.length,4,'An unavailable service is not retried as an expired cursor');
});
test('manual region choice wins a delayed approximate lookup and only its canonical ID is remembered',async()=>{
 let detected;const geo=new Promise(resolve=>{detected=resolve});const t=await setup({hosted:true,pathname:'/eladoknak/',detectLandingRegion:()=>geo});assert.deepEqual(JSON.parse(JSON.stringify(t.landingCalls)),[{}]);let select=t.document.getElementById('seller-campaign-region');select.value='HU321';select.handlers.change({currentTarget:select});await settle();assert.equal(t.regionStorage.get('otthonra.landing.region'),'HU321');assert.match(t.document.getElementById('app').innerHTML,/Debrecen/);detected('HU110');await settle();assert.deepEqual(JSON.parse(JSON.stringify(t.landingCalls)),[{},{region:'HU321'}]);assert.equal(t.document.getElementById('seller-campaign-region').value,'HU321');
});
test('approximate region is optional and not persisted; saved manual region bypasses lookup',async()=>{
 const auto=await setup({hosted:true,hash:'',detectLandingRegion:async()=> 'HU321'});await settle();assert.deepEqual(JSON.parse(JSON.stringify(auto.landingCalls)),[{},{region:'HU321'}]);assert.equal(auto.regionStorage.size,0);
 let lookups=0;const saved=await setup({hosted:true,hash:'',regionStorage:{'otthonra.landing.region':'HU321'},detectLandingRegion:async()=>{lookups++;return 'HU110'}});assert.deepEqual(JSON.parse(JSON.stringify(saved.landingCalls)),[{region:'HU321'}]);assert.equal(lookups,0);assert.match(saved.document.getElementById('app').innerHTML,/Debrecen/);
});
test('regional empty results remain honest and national fallback clears remembered choice',async()=>{
 const t=await setup({hosted:true,hash:'',regionStorage:{'otthonra.landing.region':'HU232'}});let html=t.document.getElementById('app').innerHTML;assert.match(html,/Ebben a régióban még nincs keresés/);assert.equal(t.document.getElementById('landing-showcase').dataset.region,'HU232');assert.doesNotMatch(html,/class="landing-search-card(?:\s[^"]*)?"|class="landing-property-card(?:\s[^"]*)?"/);await t.click({action:'landing-national'});html=t.document.getElementById('app').innerHTML;assert.equal(t.document.getElementById('landing-showcase').dataset.region,'');assert.match(html,/class="landing-search-card(?:\s[^"]*)?"/);assert.equal(t.regionStorage.has('otthonra.landing.region'),false);
});
test('public API failure offers retry without substituting demo or erasing regional choices',async()=>{
 let requests=0;const t=await setup({hosted:true,hash:'',fetchLanding:async input=>{if(++requests===1)throw new Error('Átmeneti hálózati hiba.');return landingFixture(input.region)}});let html=t.document.getElementById('app').innerHTML;assert.match(html,/A válogatás most nem elérhető/);assert.doesNotMatch(html,/class="landing-search-card(?:\s[^"]*)?"|sidebar/);assert.equal(t.getSelectedModel(),null);await t.click({action:'landing-retry'});html=t.document.getElementById('app').innerHTML;assert.match(html,/class="landing-search-card(?:\s[^"]*)?"/);
});
test('a late public response cannot replace the authentication page',async()=>{
 let release,requests=0;const pending=new Promise(resolve=>{release=resolve}),t=await setup({hosted:true,hash:'',fetchLanding:()=>++requests===1?landingFixture():pending});const retry=t.click({action:'landing-retry'});await settle();await t.click({action:'auth-mode',mode:'register'});assert.ok(t.document.getElementById('hosted-auth-form'));release(landingFixture('HU321'));await retry;assert.ok(t.document.getElementById('hosted-auth-form'));assert.equal(t.ctx.location.hash,'#register');
});
test('email notification entry resolves an owned exact event beyond the first page without touching an unrelated draft',async()=>{
 const id='12345678-9abc-4def-8123-456789abcdef',baseline=createModel().getState(),draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Független mentetlen keresés',type:'Lakás',maxPrice:70})),calls=[],tabStorage=new Map();
 const notice={id,kind:'credit_added',text:'Jóváírás',createdAt:new Date().toISOString(),readAt:null,target:{page:'credits'}};
 const ui=await setup({hosted:true,authenticated:true,hash:'#notifications?notification='+id,sessionStorage:tabStorage,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{
  userId:baseline.user.id,getState:async()=>structuredClone(baseline),notifications:async()=>({items:[],total:70,unreadCount:2,offset:0,limit:50,hasMore:true}),
  getNotificationContext:async selected=>{calls.push('context:'+selected);return {notification:notice,available:true,target:notice.target,canActivate:false};},
  markNotificationRead:async selected=>{calls.push('read:'+selected);return {...notice,readAt:new Date().toISOString(),unreadCount:1};},
  activate:async()=>{calls.push('activate');},saveEntity:async()=>{calls.push('save');throw new Error('Unrelated draft');}}});
 assert.deepEqual(calls,['context:'+id,'read:'+id]);assert.equal(ui.ctx.location.hash,'#credits');
 assert.equal(tabStorage.has(emailNotificationEntry.EMAIL_NOTIFICATION_ENTRY_KEY),false);
 assert.equal(ui.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY),JSON.stringify(draft));
});

test('email notification entry activates only its authorized exact own profile and opens the linked incoming pair',async()=>{
 const id='92345678-9abc-4def-8123-456789abcdef',raw=incomingFixture(),store=createModel({getItem:()=>JSON.stringify(raw),setItem(){}}),calls=[];
 store.activate('search','own-s2');const older=store.incomingLikes().items.find(item=>item.id==='p4');store.activate('search','own-s1');assert.ok(older);
 const notice=activityNotice(id,'incoming_like',{page:'incoming',entityKind:'search',entityId:'own-s2',propertyId:'p4',searchRequestId:'own-s2'});
 const ui=await setup({hosted:true,authenticated:true,hash:'#notifications?notification='+id,initialRaw:raw,apiOverrides:{userId:'me',getState:async()=>store.getState(),
  notifications:async()=>({items:[],total:70,offset:0,limit:50,hasMore:true}),getNotificationContext:async selected=>{calls.push('context:'+selected);return{notification:notice,available:true,target:notice.target,canActivate:true,item:older};},
  markNotificationRead:async selected=>{calls.push('read:'+selected);return{...notice,readAt:new Date().toISOString(),unreadCount:0};},
  activate:async(kind,profileId)=>{calls.push('activate:'+profileId);return store.activate(kind,profileId);},incomingLikes:async()=>({items:[],total:60,offset:0,limit:50,hasMore:true,active:store.getState().active})}});
 assert.deepEqual(calls,['context:'+id,'read:'+id,'activate:own-s2']);assert.equal(ui.ctx.location.hash,'#incoming');
 assert.equal(store.getState().active.id,'own-s2');assert.equal(ui.document.currentModal.getAttribute('data-notification-context'),id);
 assert.match(ui.document.getElementById('modal-root').innerHTML,new RegExp(older.title));
});

test('anonymous email notification entry resumes after login before draft validation or automatic save',async()=>{
 const id='22345678-9abc-4def-8123-456789abcdef',draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',{title:'Másik munkafolyamat telke',type:'Telek',price:30,area:500})),calls=[],tabStorage=new Map();
 const notice={id,kind:'credit_added',text:'Jóváírás',createdAt:new Date().toISOString(),readAt:null,target:{page:'credits'}};
 const ui=await setup({hosted:true,hash:'#notifications?notification='+id,sessionStorage:tabStorage,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{
  userId:'me',notifications:async()=>({items:[],total:0,offset:0,limit:50,hasMore:false}),getNotificationContext:async selected=>{calls.push('context:'+selected);return{notification:notice,available:true,target:notice.target,canActivate:false};},
  markNotificationRead:async selected=>{calls.push('read:'+selected);return{...notice,readAt:new Date().toISOString(),unreadCount:0};},saveEntity:async()=>{calls.push('save');throw new Error('Must not save');}}});
 assert.equal(ui.ctx.location.hash,'#login');assert.deepEqual(calls,[]);assert.ok(tabStorage.has(emailNotificationEntry.EMAIL_NOTIFICATION_ENTRY_KEY));
 const replacement={...draft,data:{...draft.data,title:'Közben másik lapon megváltozott'}};ui.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(replacement));
 const form=ui.document.getElementById('hosted-auth-form');form.values=hostedCredentials;await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(ui.connected.length,1);assert.deepEqual(calls,['context:'+id,'read:'+id]);assert.equal(ui.ctx.location.hash,'#credits');
 assert.equal(ui.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY),JSON.stringify(replacement));
});

test('email notification authentication survives pending OTP and reload without saving a preexisting or replaced draft',async()=>{
 const id='32345678-9abc-4def-8123-456789abcdef',draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Őrzendő piszkozat',type:'Lakás',maxPrice:80})),tabStorage=new Map(),regionStorage=new Map([[onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(draft)]]),calls=[];
 const baseline=createModel().getState(),notice={id,kind:'credit_added',text:'Jóváírás',createdAt:new Date().toISOString(),readAt:null,target:{page:'credits'}};
 const apiOverrides={userId:baseline.user.id,verificationRequired:true,pendingUser:{id:baseline.user.id,email:'tester@lakaspiac.com'},deliveryAvailable:true,
  getState:async()=>{calls.push('state');return structuredClone(baseline);},notifications:async()=>({items:[],total:0,offset:0,limit:50,hasMore:false}),
  getNotificationContext:async selected=>{calls.push('context:'+selected);return{notification:notice,available:true,target:notice.target,canActivate:false};},
  markNotificationRead:async selected=>{calls.push('read:'+selected);return{...notice,readAt:new Date().toISOString(),unreadCount:0};},saveEntity:async()=>{calls.push('save');throw new Error('Must not save');}};
 let ui=await setup({hosted:true,hash:'#notifications?notification='+id,sessionStorage:tabStorage,regionStorage,apiOverrides});
 let form=ui.document.getElementById('hosted-auth-form');form.values=hostedCredentials;await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(ui.ctx.location.hash,'#verify-email');assert.deepEqual(calls,[]);assert.ok(tabStorage.has(emailNotificationEntry.EMAIL_NOTIFICATION_ENTRY_KEY));
 const changed={...draft,data:{...draft.data,title:'OTP alatt megváltozott'}};regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(changed));
 ui=await setup({hosted:true,authenticated:true,hash:'#verify-email',sessionStorage:tabStorage,regionStorage,apiOverrides:{...apiOverrides,verifyEmailCode:async code=>{
  calls.push('code:'+code);ui.model.verificationRequired=false;ui.model.pendingUser=null;return{verified:true,user:baseline.user,model:ui.model};}}});
 assert.deepEqual(calls,[],'Pending sessions never read private workspace data before verification.');
 form=ui.document.getElementById('email-verification-form');form.values={code:'123456'};ui.document.getElementById('email-verification-code').value='123456';await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(calls[0],'code:123456');assert.ok(calls.includes('context:'+id));assert.ok(calls.includes('read:'+id));assert.ok(!calls.includes('save'));
 assert.equal(ui.ctx.location.hash,'#credits');assert.equal(regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY),JSON.stringify(changed));assert.equal(tabStorage.has(emailNotificationEntry.EMAIL_NOTIFICATION_ENTRY_KEY),false);
});

test('a different account cannot read or activate a private email notification and receives the normal unavailable dialog',async()=>{
 const id='42345678-9abc-4def-8123-456789abcdef',calls=[],draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Nem menthető automatikusan',type:'Lakás',maxPrice:50}));
 const ui=await setup({hosted:true,authenticated:true,hash:'#notifications?notification='+id,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{
  userId:'me',notifications:async()=>({items:[],total:0,offset:0,limit:50,hasMore:false}),getNotificationContext:async selected=>{calls.push('context:'+selected);throw Object.assign(new Error('Unavailable'),{status:404});},
  markNotificationRead:async()=>{calls.push('read');},activate:async()=>{calls.push('activate');},saveEntity:async()=>{calls.push('save');}}});
 assert.deepEqual(calls,['context:'+id]);assert.equal(ui.ctx.location.hash,'#notifications');assert.match(ui.document.getElementById('modal-root').innerHTML,/Az esemény már nem nyitható meg/);
 assert.equal(ui.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY),JSON.stringify(draft));
});

test('a mismatched exact email notification receipt cannot read or activate a different event',async()=>{
 const id='72345678-9abc-4def-8123-456789abcdef',calls=[];
 const ui=await setup({hosted:true,authenticated:true,hash:'#notifications?notification='+id,apiOverrides:{userId:'me',
  notifications:async()=>({items:[],total:0,offset:0,limit:50,hasMore:false}),getNotificationContext:async()=>({notification:{id:'82345678-9abc-4def-8123-456789abcdef'},available:true,canActivate:true,target:{page:'incoming',entityKind:'search',entityId:'own-s2'}}),
  markNotificationRead:async()=>{calls.push('read');},activate:async()=>{calls.push('activate');}}});
 assert.deepEqual(calls,[]);assert.equal(ui.ctx.location.hash,'#notifications');assert.match(ui.document.getElementById('modal-root').innerHTML,/Az esemény már nem nyitható meg/);
});

test('session expiry during an email notification lookup retains the handoff for reauthentication and never falls back to draft save',async()=>{
 const id='62345678-9abc-4def-8123-456789abcdef',calls=[],tabStorage=new Map(),draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Lejáró munkamenet mellett is helyben marad',type:'Lakás',maxPrice:70}));let lookups=0;
 const notice={id,kind:'credit_added',text:'Jóváírás',createdAt:new Date().toISOString(),readAt:null,target:{page:'credits'}};
 const ui=await setup({hosted:true,authenticated:true,hash:'#notifications?notification='+id,sessionStorage:tabStorage,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{userId:'me',
  notifications:async()=>({items:[],total:0,offset:0,limit:50,hasMore:false}),getNotificationContext:async()=>{calls.push('context');if(++lookups===1)throw Object.assign(new Error('Lejárt a munkameneted.'),{status:401});return{notification:notice,available:true,target:notice.target,canActivate:false};},
  markNotificationRead:async()=>{calls.push('read');return{...notice,readAt:new Date().toISOString(),unreadCount:0};},saveEntity:async()=>{calls.push('save');throw new Error('Must not save');}}});
 assert.equal(ui.ctx.location.hash,'#login');assert.ok(tabStorage.has(emailNotificationEntry.EMAIL_NOTIFICATION_ENTRY_KEY));assert.deepEqual(calls,['context']);
 const form=ui.document.getElementById('hosted-auth-form');form.values=hostedCredentials;await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.deepEqual(calls,['context','context','read']);assert.equal(ui.ctx.location.hash,'#credits');assert.equal(tabStorage.has(emailNotificationEntry.EMAIL_NOTIFICATION_ENTRY_KEY),false);
 assert.equal(ui.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY),JSON.stringify(draft));
});

test('invalid or duplicate notification IDs never start login, workspace reads or draft writes',async()=>{
 for(const query of ['notification=bad','notification=12345678-9abc-4def-8123-456789abcdef&notification=12345678-9abc-4def-8123-456789abcdef']){
  const calls=[],ui=await setup({hosted:true,hash:'#notifications?'+query,apiOverrides:{getState:async()=>{calls.push('state');throw new Error('Forbidden');},saveEntity:async()=>{calls.push('save');}}});
  assert.deepEqual(calls,[]);assert.equal(ui.connected.length,0);assert.match(ui.document.getElementById('app').innerHTML,/Az értesítés nem nyitható meg/);assert.doesNotMatch(ui.document.getElementById('app').innerHTML,/hosted-auth-form/);
 }
});

test('a stale email notification context cannot mark read or activate after navigation changes',async()=>{
 const id='52345678-9abc-4def-8123-456789abcdef',calls=[];let resolve;
 const notice={id,kind:'incoming_like',text:'Érdeklődés',createdAt:new Date().toISOString(),readAt:null,target:{page:'incoming',entityKind:'search',entityId:'own-s2'}};
 const ui=await setup({hosted:true,authenticated:true,hash:'#notifications',apiOverrides:{userId:'me',notifications:async()=>({items:[],total:0,offset:0,limit:50,hasMore:false}),
  getNotificationContext:async()=>await new Promise(ready=>{resolve=ready;}),markNotificationRead:async()=>{calls.push('read');},activate:async()=>{calls.push('activate');}}});
 ui.ctx.location.hash='#notifications?notification='+id;const opening=ui.ui.render();await settle();assert.ok(resolve);
 ui.ctx.location.hash='#settings';await ui.ui.render();resolve({notification:notice,available:true,target:notice.target,canActivate:true});await opening;
 assert.deepEqual(calls,[]);assert.equal(ui.ctx.location.hash,'#settings');
});

test('refund notifications show safe unread rows while opening the menu clears only the new-event badge',async()=>{
 let readAt=null,resolveRead,newCount=1,visits=0;const through='2026-11-08T10:30:00Z',wait=new Promise(resolve=>{resolveRead=resolve});const item={id:'notice-1',kind:'like_refund',amount:2,text:'A 2 kreditedet visszatérítettük. <b>biztonságos</b>',decisionId:'decision-1',createdAt:'2026-11-08T10:00:00Z',readAt:null};const state=createModel({getItem:()=>null,setItem:()=>{}}).getState();const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>({...state,unreadNotificationCount:readAt?0:1,newNotificationCount:newCount}),notifications:async()=>({items:[{...item,readAt}],total:1,unreadCount:readAt?0:1,newCount,visitThrough:through,offset:0,limit:50,hasMore:false}),markNotificationsVisited:async({through:boundary})=>{assert.equal(boundary,through);visits++;newCount=0;return{newCount,visitedAt:through};},markNotificationRead:async()=>{await wait;readAt='2026-11-08T11:00:00Z';return {...item,readAt,unreadCount:0}}}});
 assert.match(t.document.getElementById('app').innerHTML,/aria-label="Értesítések, 1 új"/);await t.click({page:'notifications'});await settle();let html=t.document.getElementById('app').innerHTML;assert.match(html,/Kreditvisszatérítés/);assert.match(html,/\+2 kredit/);assert.match(html,/&lt;b&gt;biztonságos&lt;\/b&gt;/);assert.match(html,/is-unread/);assert.equal(visits,1);assert.equal(t.ui.getModelState().unreadNotificationCount,1);assert.equal(t.document.getElementById('notifications-nav-count').hidden,false);assert.equal(t.document.getElementById('notifications-nav-count').classList.contains('is-total'),true);const marking=t.click({action:'notification-read',id:item.id});await settle();assert.match(t.document.getElementById('app').innerHTML,/is-unread/);resolveRead();await marking;html=t.document.getElementById('app').innerHTML;assert.doesNotMatch(html,/is-unread/);assert.equal(t.document.getElementById('notifications-nav-count').hidden,true);assert.equal(t.document.getElementById('notifications-top-count').hidden,true);assert.match(html,/Elolvasva/);assert.equal((await t.model.getState()).credits,24);
});
test('notification paging appends unique items and ignores late results after navigation',async()=>{
 const first={id:'n1',kind:'like_refund',amount:1,text:'Első visszatérítés.',createdAt:'2026-11-08T10:00:00Z',readAt:null},second={...first,id:'n2',text:'Második visszatérítés.'};let release;const pending=new Promise(resolve=>{release=resolve});const t=await setup({hosted:true,authenticated:true,apiOverrides:{notifications:async({offset=0}={})=>offset?pending:{items:[first],total:2,unreadCount:2,offset:0,limit:1,hasMore:true}}});await t.click({page:'notifications'});const loading=t.click({action:'notifications-more'});await settle();await t.click({page:'settings'});release({items:[first,second],total:2,unreadCount:2,offset:1,limit:1,hasMore:false});await loading;assert.equal(t.ctx.location.hash,'#settings');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Második visszatérítés/);
 const appended=await setup({hosted:true,authenticated:true,apiOverrides:{notifications:async({offset=0}={})=>({items:offset?[first,second]:[first],total:2,unreadCount:2,offset,limit:1,hasMore:!offset})}});await appended.click({page:'notifications'});await appended.click({action:'notifications-more'});const html=appended.document.getElementById('app').innerHTML;assert.equal((html.match(/data-notification-id=/g)||[]).length,2);assert.doesNotMatch(html,/notifications-more/);
});
test('empty notifications explain account activity and failed read preserves the unread state',async()=>{
 const empty=await setup({hosted:true,authenticated:true,apiOverrides:{notifications:async()=>({items:[],total:0,unreadCount:0,offset:0,limit:50,hasMore:false})}});await empty.click({page:'notifications'});assert.match(empty.document.getElementById('app').innerHTML,/Még nincs értesítésed/);assert.match(empty.document.getElementById('app').innerHTML,/profiljaid kedveléseit, párosításait, üzeneteit/);
 const item={id:'n1',kind:'like_refund',amount:1,text:'Visszatérítés',createdAt:'2026-11-08T10:00:00Z',readAt:null};const t=await setup({hosted:true,authenticated:true,apiOverrides:{notifications:async()=>({items:[item],total:1,offset:0,limit:50,hasMore:false}),markNotificationRead:async()=>{throw new Error('Nem sikerült menteni.')}}});await t.click({page:'notifications'});await t.click({action:'notification-read',id:'n1'});assert.match(t.document.getElementById('app').innerHTML,/is-unread/);assert.match(t.document.getElementById('toast').textContent,/Nem sikerült menteni/);
});
function activityNotice(id,kind,target=null){return{id,kind,amount:0,text:`${kind} <img src=x onerror=alert(1)>`,createdAt:'2026-11-19T10:00:00Z',readAt:null,target};}
test('notifications gather every profile and event family without activating or reading anything on entry',async()=>{
 const base=createModel({getItem:()=>null,setItem:()=>{}}).getState(),kinds=['incoming_like','match_created','message_received','feedback_received','feedback_completed','feedback_expired','credit_added','like_refund','feedback_refund'];let reads=0,activations=0;
 const items=kinds.map((kind,index)=>({...activityNotice('all-'+index,kind,{page:index<3?'incoming':index<6?'insights':'credits',entityKind:index<3?'search':'property',entityId:index<3?'own-s2':'own-p1'}),amount:index>=6?index+1:0}));
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>({...base,unreadNotificationCount:items.length,newNotificationCount:items.length}),notifications:async()=>({items,total:items.length,unreadCount:items.length,offset:0,limit:50,hasMore:false}),markNotificationRead:async()=>{reads++;},activate:async()=>{activations++;}}});
 await t.click({page:'notifications'});const html=t.document.getElementById('app').innerHTML;assert.equal((html.match(/data-notification-id=/g)||[]).length,kinds.length);assert.match(html,/Új kedvelés|Új párosítás|Új üzenet/);assert.match(html,/Új visszajelzés|Teljesült a visszajelzés-csomagod|Lejárt a visszajelzés-csomagod/);assert.match(html,/Kreditjóváírás|Kreditvisszatérítés/);assert.match(html,/Keresés ·/);assert.match(html,/Eladó ingatlan ·/);assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.doesNotMatch(html,/<img src=x/);assert.equal(reads,0);assert.equal(activations,0);assert.equal(t.document.getElementById('notifications-nav-count').hidden,false);assert.equal(t.ui.getModelState().unreadNotificationCount,kinds.length);assert.match(html,/Kapcsolatfelvételi kérelmek/);
});
test('selected read receipt updates unread rows without changing since-visit badges or refreshing the account',async()=>{
 const base=createModel({getItem:()=>null,setItem:()=>{}}).getState(),item=activityNotice('read-current','incoming_like');let freeze=false,reads=0,stateReads=0;
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>{stateReads++;if(freeze)return await new Promise(()=>{});return{...base,unreadNotificationCount:7,newNotificationCount:3};},notifications:async()=>({items:[item],total:7,unreadCount:7,offset:0,limit:50,hasMore:false}),markNotificationRead:async id=>{reads++;assert.equal(id,item.id);return{...item,readAt:'2026-11-19T11:00:00Z',unreadCount:4};}}});
 await t.click({page:'notifications'});const before=stateReads;freeze=true;await t.click({action:'notification-read',id:item.id});assert.equal(stateReads,before);assert.equal(reads,1);assert.equal(t.document.getElementById('notifications-nav-count').textContent,'3 új');assert.equal(t.document.getElementById('notifications-top-count').textContent,'3 új');assert.equal(t.document.getElementById('notifications-top-button').getAttribute('aria-label'),'Értesítések, 3 új');assert.doesNotMatch(t.document.getElementById('notifications-list').innerHTML,/is-unread/);await t.click({action:'notification-read',id:item.id});assert.equal(reads,1,'Already-read selection must not repeat the write');
});
test('header notification popup preserves the current settings form and acknowledges only its painted first page',async()=>{
 let visits=0,reads=0;const base=createModel().getState(),through='2026-12-09T12:00:00Z',notice={id:'popup-n1',kind:'credit_added',text:'Popup értesítés',amount:3,createdAt:through,readAt:null,target:{page:'credits'}};
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>({...base,newNotificationCount:3,unreadNotificationCount:1}),notifications:async()=>({items:[notice],total:1,newCount:3,unreadCount:1,visitedAt:null,visitThrough:through,offset:0,limit:50,hasMore:false}),markNotificationsVisited:async({through:boundary})=>{visits++;assert.equal(boundary,through);assert.ok(t.document.getElementById('notification-popup-list'));return{newCount:1,visitedAt:through};},markNotificationRead:async()=>{reads++;return{...notice,readAt:through,unreadCount:0};}}});
 await t.click({page:'settings'});const form=t.document.getElementById('profile-form'),name=t.document.getElementById('f-name');name.value='Megőrzött név';form.dataset.unsaved='true';name.focus();const before=t.document.getElementById('app').innerHTML;
 assert.match(before,/id="notifications-top-button"[^>]*data-action="notifications-popup"/);assert.doesNotMatch(before,/id="notifications-top-button"[^>]*data-page=/);
 await t.click({action:'notifications-popup'});await settle();assert.equal(t.ctx.location.hash,'#settings');assert.equal(t.document.getElementById('profile-form'),form);assert.equal(name.value,'Megőrzött név');assert.equal(visits,1);assert.equal(t.ui.getModelState().unreadNotificationCount,1,'A menu visit never marks individual events read');assert.equal(t.document.getElementById('notifications-top-count').textContent,'1 új','Events after the visit boundary remain new');assert.match(t.document.getElementById('notification-popup-root').innerHTML,/Popup értesítés/);const popup=t.document.getElementById('notification-popup-panel');assert.equal(popup.getAttribute('aria-label'),'Értesítések');assert.equal(t.document.activeElement,popup,'The content-only dialog retains accessible initial focus');assert.doesNotMatch(t.document.getElementById('notification-popup-root').innerHTML,/notification-popup-heading|notification-popup-title|notification-popup-close|notification-summary/);
 await t.click({action:'notification-read',id:notice.id});assert.equal(reads,1);assert.equal(t.ctx.location.hash,'#settings');assert.doesNotMatch(t.document.getElementById('notification-popup-list').innerHTML,/is-unread/);assert.doesNotMatch(t.document.getElementById('notification-popup-list').innerHTML,/notification-summary/,'An individual read refresh does not restore the removed popup summary');
 await t.click({action:'notifications-popup'});assert.equal(t.document.getElementById('notification-popup-root').innerHTML,'');assert.equal(t.document.getElementById('profile-form'),form);assert.equal(name.value,'Megőrzött név');assert.equal(t.document.activeElement,name);assert.equal(t.document.getElementById('notifications-top-button').getAttribute('aria-expanded'),'false');
});
test('unavailable notification shortcuts preserve the standalone editor and its unsaved fields',async()=>{
 const t=await setup({mockMaps:true});t.ui.openEditor('search','own-s1');await settle();const form=t.document.getElementById('entity-form'),description=t.document.getElementById('f-description'),route=t.ctx.location.hash;description.value='Félbehagyott szerkesztés';
 assert.equal(t.document.getElementById('notifications-top-button'),null);await t.click({action:'notifications-popup'});assert.equal(t.document.getElementById('entity-form'),form);assert.equal(t.document.getElementById('notification-popup-root'),null);assert.equal(description.value,'Félbehagyott szerkesztés');
 await t.document.handlers.keydown({key:'Escape',target:description,preventDefault(){}});assert.equal(t.document.getElementById('entity-form'),form);assert.equal(t.ctx.location.hash,route);assert.equal(description.value,'Félbehagyott szerkesztés');assert.equal(t.document.getElementById('modal-root').getAttribute('inert'),null);
});
test('closing a loading notification popup discards its late response and never acknowledges unseen events',async()=>{
 let resolve,visits=0,loads=0;const pending=new Promise(done=>{resolve=done;}),base=createModel().getState(),t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>({...base,newNotificationCount:2}),notifications:async()=>{loads++;return pending;},markNotificationsVisited:async()=>{visits++;return{newCount:0,visitedAt:'2026-12-09T12:00:00Z'};}}});
 const opening=t.click({action:'notifications-popup'});await settle();assert.match(t.document.getElementById('notification-popup-root').innerHTML,/Betöltjük az értesítéseket/);const before=t.ui.getModelState();for(const key of ['ArrowRight','ArrowLeft'])await t.document.handlers.keydown({key,target:t.document.getElementById('notification-popup-panel'),preventDefault(){}});assert.equal(t.ui.getModelState().decisions.length,before.decisions.length,'Popup arrow keys cannot decide the underlying discovery card');assert.equal(t.ui.getModelState().credits,before.credits);await t.click({action:'notifications-popup'});assert.equal(loads,1,'A second bell click closes the loading popup without another list read');assert.equal(t.document.getElementById('notifications-top-button').getAttribute('aria-expanded'),'false');resolve({items:[],total:0,unreadCount:0,newCount:2,visitThrough:'2026-12-09T12:00:00Z',offset:0,limit:50,hasMore:false});await opening;await settle();assert.equal(visits,0);assert.equal(t.ui.getModelState().newNotificationCount,2);assert.equal(t.document.getElementById('notification-popup-root').innerHTML,'');assert.equal(t.ctx.location.hash,'');
});
test('failed notification popup load preserves the menu badge and retries without leaving the workflow',async()=>{
 let fail=true,visits=0;const base=createModel().getState(),t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>({...base,newNotificationCount:2}),notifications:async()=>{if(fail)throw new Error('Átmeneti lista hiba');return{items:[],total:0,newCount:2,unreadCount:0,visitThrough:'2026-12-09T12:00:00Z',offset:0,limit:50,hasMore:false};},markNotificationsVisited:async()=>{visits++;return{newCount:0,visitedAt:'2026-12-09T12:00:00Z'};}}});
 await t.click({page:'settings'});const form=t.document.getElementById('profile-form');await t.click({action:'notifications-popup'});assert.match(t.document.getElementById('notification-popup-root').innerHTML,/Átmeneti lista hiba/);assert.equal(visits,0);assert.equal(t.ui.getModelState().newNotificationCount,2);fail=false;await t.click({action:'notifications-popup-retry'});await settle();assert.equal(visits,1);assert.equal(t.ctx.location.hash,'#settings');assert.equal(t.document.getElementById('profile-form'),form);assert.equal(t.document.getElementById('notifications-top-count').hidden,true);
});
test('popup pagination deduplicates results without leaving the page and discards a closed-popup flight',async()=>{
 let finish,signal,offsets=[],visits=0,delayed=false;const through='2026-12-09T12:00:00Z',first={id:'popup-first',kind:'credit_added',text:'Első popup esemény',createdAt:through,readAt:null},second={...first,id:'popup-second',text:'Második popup esemény'},pending=new Promise(resolve=>{finish=resolve;});
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{notifications:async(options={})=>{offsets.push(options.offset||0);if(options.offset){if(delayed){signal=options.signal;return await pending;}return{items:[first,second],total:2,offset:1,limit:1,hasMore:false};}return{items:[first],total:2,offset:0,limit:1,hasMore:true,visitThrough:through};},markNotificationsVisited:async()=>{visits++;return{newCount:0,visitedAt:through};}}});
 await t.click({action:'notifications-popup'});await t.click({action:'notifications-more'});assert.deepEqual(offsets,[0,1]);assert.equal((t.document.getElementById('notification-popup-list').innerHTML.match(/data-notification-id=/g)||[]).length,2);assert.equal(visits,1);assert.equal(t.ctx.location.hash,'');await t.click({action:'notifications-popup'});
 delayed=true;await t.click({action:'notifications-popup'});const loading=t.click({action:'notifications-more'});await settle();await t.click({action:'notifications-popup'});assert.equal(signal.aborted,true);finish({items:[second],total:2,offset:1,limit:1,hasMore:false});await loading;assert.equal(t.document.getElementById('notification-popup-root').innerHTML,'');assert.equal(visits,2);
});

test('notification message navigation completes before a later painted-message acknowledgement can fail',async()=>{
 const store=createModel(),base=store.getState(),match=store.matches({activeOnly:true})[0],notice={id:'popup-message',kind:'message_received',text:'Üzenet',createdAt:'2026-12-09T12:00:00Z',readAt:null,target:{page:'messages',entityKind:base.active.kind,entityId:base.active.id,matchId:match.id}};let reads=0;
 const t=await setup({hosted:true,authenticated:true,captureAnimationFrames:true,apiOverrides:{getState:async()=>store.getState(),matches:options=>store.matches(options),notifications:async()=>({items:[notice],total:1,offset:0,limit:50,hasMore:false}),getNotificationContext:async()=>({notification:notice,available:true,target:notice.target,canActivate:true}),markNotificationRead:async()=>({...notice,readAt:notice.createdAt}),activate:async(kind,id)=>store.activate(kind,id),markRead:async()=>{reads++;throw new Error('Az üzenet most nem nyitható meg.');}}});
 await t.click({action:'notifications-popup'});await t.click({action:'notification-open',id:notice.id});assert.equal(t.ctx.location.hash,'#messages/chat/'+notice.target.matchId);assert.equal(reads,0);assert.ok(t.document.getElementById('chat-form'));assert.equal(t.document.getElementById('notification-popup-root').innerHTML,'');assert.equal(t.document.getElementById('modal-root').getAttribute('inert'),null);
 const form=t.document.getElementById('chat-form');form.dataset.unsaved='true';form.focus();t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(reads,1);assert.equal(t.document.getElementById('chat-form'),form);assert.equal(t.document.activeElement,form);assert.equal(t.document.getElementById('messages-nav-count').hidden,false);assert.match(t.document.getElementById('toast').textContent,/olvasottságát/);
 await t.ui.render({preserve:true});t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(reads,1,'A failed POST is not replayed by an automatic workspace refresh');
});

test('popup notification targets navigate only after an explicit selection and close the overlay',async()=>{
 const base=createModel().getState(),notice={id:'popup-credit',kind:'credit_added',text:'Jóváírás',createdAt:'2026-12-09T12:00:00Z',readAt:null,target:{page:'credits'}},t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>({...base,newNotificationCount:1,unreadNotificationCount:1}),notifications:async()=>({items:[notice],total:1,unreadCount:1,offset:0,limit:50,hasMore:false}),getNotificationContext:async()=>({notification:notice,available:true,target:notice.target,canActivate:false}),markNotificationRead:async()=>({...notice,readAt:'2026-12-09T12:00:00Z',unreadCount:0})}});
 await t.click({page:'settings'});await t.click({action:'notifications-popup'});assert.equal(t.ctx.location.hash,'#settings');await t.click({action:'notification-open',id:notice.id});await settle();assert.equal(t.ctx.location.hash,'#credits');assert.equal(t.document.getElementById('notification-popup-root').innerHTML,'');
});

test('an expiring request notification uses clock styling and opens its exact incoming pair on the matching own profile',async()=>{
 const raw=incomingFixture(),store=createModel({getItem:()=>JSON.stringify(raw),setItem(){} });store.activate('search','own-s2');const item={...store.incomingLikes().items.find(row=>row.id==='p4'),expiresAt:new Date(Date.now()+8*3600000).toISOString(),isExpired:false};store.activate('search','own-s1');const target={page:'incoming',entityKind:'search',entityId:'own-s2',propertyId:'p4',searchRequestId:'own-s2'},notice={...activityNotice('request-deadline-warning','incoming_expiring',target),amount:2,text:'A profilodra érkezett kapcsolatfelvételi kérelem 24 órán belül lejár.'},calls=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#notifications',captureAnimationFrames:true,initialRaw:raw,apiOverrides:{getState:()=>({...store.getState(),unreadNotificationCount:notice.readAt?0:1,newNotificationCount:1}),notifications:()=>({items:[notice],total:1,unreadCount:notice.readAt?0:1,newCount:1,offset:0,limit:50,hasMore:false}),getNotificationContext:(id,options)=>{calls.push('context:'+id);assert.ok(options.signal);return {notification:notice,available:true,target,canActivate:true,item};},markNotificationRead:id=>{calls.push('read:'+id);notice.readAt=new Date().toISOString();return {...notice,unreadCount:0};},activate:(kind,id)=>{calls.push('activate:'+kind+':'+id);return store.activate(kind,id);},incomingLikes:()=>{calls.push('incoming-page');return {active:store.getState().active,items:[],total:61,offset:0,limit:50,hasMore:true,nextCursor:'fixture-deadline-tail',snapshotAt:new Date().toISOString()};}}});
 const before=store.getState(),html=t.document.getElementById('app').innerHTML;assert.match(html,/<h2>Hamarosan lejáró kapcsolatfelvételi kérelem<\/h2>/);assert.match(html,/M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z/,'The deadline warning uses the existing clock artwork');assert.doesNotMatch(html,/refund-icon|refund-amount|\+2 kredit/,'A deadline warning never appears as a financial credit');assert.deepEqual(calls,[]);
 await t.click({action:'notification-open',id:notice.id});await settle();assert.equal(t.ctx.location.hash,'#incoming');assert.deepEqual(store.getState().active,{kind:'search',id:'own-s2'});assert.deepEqual(calls,['context:'+notice.id,'read:'+notice.id,'activate:search:own-s2','incoming-page']);assert.equal(t.document.currentModal.getAttribute('data-notification-context'),notice.id);const details=t.document.getElementById('modal-root').innerHTML;assert.ok(details.includes(item.title));assert.match(details,/data-kind="property" data-id="p4"/);assert.doesNotMatch(details,/data-kind="property" data-id="p1"|peter@example.hu|eszter@example.hu/);assert.equal(store.getState().credits,before.credits);assert.deepEqual(store.getState().decisions,before.decisions);
});

test('notification opens an exact older incoming pair on its inactive own profile even outside the first incoming page',async()=>{
 const raw=incomingFixture(),store=createModel({getItem:()=>JSON.stringify(raw),setItem:()=>{}});store.activate('search','own-s2');const older=store.incomingLikes().items.find(item=>item.id==='p4');assert.ok(older);store.activate('search','own-s1');const notice=activityNotice('old-like','incoming_like',{page:'incoming',entityKind:'search',entityId:'own-s2',propertyId:'p4',searchRequestId:'own-s2'}),calls=[];
 const t=await setup({hosted:true,authenticated:true,captureTimers:true,initialRaw:raw,apiOverrides:{getState:async()=>({...store.getState(),unreadNotificationCount:notice.readAt?0:1}),notifications:async()=>({items:[notice],total:1,unreadCount:notice.readAt?0:1,offset:0,limit:50,hasMore:false}),incomingLikes:async()=>({items:[],total:60,unreadCount:60,offset:0,limit:50,hasMore:true,active:store.getState().active}),getNotificationContext:async(id,options)=>{calls.push('context');assert.equal(id,notice.id);assert.ok(options.signal);return{notification:notice,available:true,target:notice.target,canActivate:true,item:older};},markNotificationRead:async id=>{calls.push('read');assert.equal(id,notice.id);notice.readAt='2026-11-19T11:00:00Z';return{...notice,unreadCount:0};},activate:async(kind,id)=>{calls.push('activate:'+id);store.activate(kind,id);}}});
 await t.click({page:'notifications'});assert.equal(store.getState().active.id,'own-s1');await t.click({action:'notification-open',id:notice.id});await settle();assert.deepEqual(calls,['context','read','activate:own-s2']);assert.equal(t.document.getElementById('active-profile-progress').hidden,false,'Notification-driven profile activation shares the switching status');assert.equal(store.getState().active.id,'own-s2');assert.equal(t.ctx.location.hash,'#incoming');assert.equal(t.document.currentModal.getAttribute('data-notification-context'),notice.id);const html=t.document.getElementById('modal-root').innerHTML;assert.match(html,new RegExp(older.title));assert.match(html,/data-id="p4"/);assert.match(html,/connection-card/);assert.match(html,/Beérkező kapcsolatfelvételi kérelem/);assert.doesNotMatch(html,/data-action="report-account"/);assert.doesNotMatch(html,/peter@example.hu|eszter@example.hu|\+36 30/);
 t.timers.find(timer=>timer.delay===2200).callback();assert.equal(t.document.getElementById('active-profile-progress').hidden,true);
 await t.click({action:'close'});await t.click({action:'incoming-details',kind:'property',id:older.id});assert.equal(t.ctx.location.hash,'#incoming');assert.equal(t.document.getElementById('modal-root').innerHTML,'','Closing the notified detail clears its older pair rather than leaving a hidden actionable context');
});
test('deleted notification remains readable and unavailable without changing the active profile',async()=>{
 const notice=activityNotice('gone-profile','incoming_like',{page:'incoming',entityKind:'search',entityId:'deleted-own-search'});let activated=0,read=0;
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{notifications:async()=>({items:[notice],total:1,unreadCount:1,offset:0,limit:50,hasMore:false}),getNotificationContext:async()=>({notification:notice,available:false,target:notice.target,canActivate:false,item:null}),markNotificationRead:async()=>{read++;return{...notice,readAt:'2026-11-19T11:00:00Z',unreadCount:0};},activate:async()=>{activated++;}}});await t.click({page:'notifications'});const active=t.ui.getModelState().active.id;await t.click({action:'notification-open',id:notice.id});assert.equal(activated,0);assert.equal(read,1);assert.equal(t.ui.getModelState().active.id,active);assert.equal(t.ctx.location.hash,'#notifications');assert.match(t.document.getElementById('modal-root').innerHTML,/már nem nyitható meg|már törölve lett/);assert.equal(t.document.getElementById('notifications-top-count').hidden,false,'Reading one notice does not clear events since the last menu visit');
});
for(const leave of ['navigation','modal','logout','session'])test(`late notification context cannot activate or mark after ${leave}`,async()=>{
 let release,signal,reads=0,activations=0;const notice=activityNotice('late-like','incoming_like',{page:'incoming',entityKind:'search',entityId:'own-s2'}),pending=new Promise(resolve=>{release=resolve;});
 const t=await setup({hosted:true,authenticated:true,regionStorage:{'otthonra.api':'session-before'},apiOverrides:{notifications:async()=>({items:[notice],total:1,unreadCount:1,offset:0,limit:50,hasMore:false}),getNotificationContext:async(_id,options)=>{signal=options.signal;return await pending;},markNotificationRead:async()=>{reads++;return{...notice,readAt:'2026-11-19T11:00:00Z',unreadCount:0};},activate:async()=>{activations++;}}});await t.click({page:'notifications'});const opening=t.click({action:'notification-open',id:notice.id});await settle();assert.ok(signal);
 if(leave==='navigation')await t.click({page:'settings'});else if(leave==='modal')t.ui.openModal('<h2>Másik ablak</h2>');else if(leave==='logout')await t.click({action:'disconnect'});else t.regionStorage.set('otthonra.api','session-after');
 release({notification:notice,available:true,target:notice.target,canActivate:true,item:{id:'p4',kind:'property',title:'Késői magánadat'}});await opening;assert.equal(reads,0);assert.equal(activations,0);assert.doesNotMatch(t.document.getElementById('modal-root').innerHTML,/Késői magánadat/);if(leave==='modal')assert.match(t.document.getElementById('modal-root').innerHTML,/Másik ablak/);if(leave==='navigation')assert.equal(t.ctx.location.hash,'#settings');
});
test('notification visits happen once after a fresh first page paints and preserve the focused list on acknowledgement',async()=>{
 const base=createModel({getItem:()=>null,setItem:()=>{}}).getState(),item=activityNotice('visit-current','incoming_like'),through='2026-11-19T11:00:00Z';
 let visits=0,newCount=3,visitedAt=null,release;const pending=new Promise(resolve=>{release=resolve;});
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>({...base,unreadNotificationCount:7,newNotificationCount:newCount,notificationLastVisitAt:visitedAt}),notifications:async({offset=0}={})=>({items:[item],total:2,unreadCount:7,newCount,visitedAt,visitThrough:visits?'2026-11-19T12:00:00Z':through,offset,limit:1,hasMore:!offset}),markNotificationsVisited:async({through:boundary})=>{visits++;assert.equal(boundary,visits===1?through:'2026-11-19T12:00:00Z');assert.ok(t.document.getElementById('notifications-list'),'Visit writes begin only after the list is painted');if(visits===1)return await pending;newCount=0;visitedAt=boundary;return{newCount,visitedAt};}}});
 assert.equal(visits,0);await t.click({page:'notifications'});await settle();assert.equal(visits,1);
 const list=t.document.getElementById('notifications-list');list.focus();assert.equal(list.innerHTMLWasAssigned,undefined);
 newCount=1;visitedAt=through;release({newCount,visitedAt:through});await settle();assert.equal(t.document.getElementById('notifications-list'),list);assert.equal(list.innerHTMLWasAssigned,undefined,'A visit acknowledgement must not remount row buttons');assert.equal(t.document.activeElement,list);assert.equal(t.document.getElementById('notifications-top-count').textContent,'1 új','An event arriving after the page boundary stays new');assert.equal(t.ui.getModelState().unreadNotificationCount,7);
 await t.ui.render();await t.click({action:'notifications-more'});await settle();assert.equal(visits,1,'Refreshes and pagination are not new menu openings');
 await t.click({page:'settings'});await t.click({page:'notifications'});await settle();assert.equal(visits,2);assert.equal(t.document.getElementById('notifications-top-count').hidden,true);assert.equal(t.ui.getModelState().unreadNotificationCount,7);
});

test('notification list reads abandoned before painting cannot mark a menu visit',async()=>{
 const base=createModel({getItem:()=>null,setItem:()=>{}}).getState(),item=activityNotice('never-shown','credit_added');let visits=0,release;
 const pending=new Promise(resolve=>{release=resolve;}),t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>({...base,newNotificationCount:2}),notifications:async()=>pending,markNotificationsVisited:async()=>{visits++;return{newCount:0,visitedAt:'2026-11-19T11:00:00Z'};}}});
 const opening=t.click({page:'notifications'});await settle();await t.click({page:'settings'});
 release({items:[item],total:1,unreadCount:1,newCount:2,visitThrough:'2026-11-19T11:00:00Z',offset:0,limit:50,hasMore:false});await opening;await settle();
 assert.equal(visits,0);assert.equal(t.ctx.location.hash,'#settings');assert.equal(t.ui.getModelState().newNotificationCount,2);assert.equal(t.document.getElementById('notifications-top-button').getAttribute('aria-label'),'Értesítések, 2 új');
});

test('an account refresh started before a visit acknowledgement cannot restore the old new-event badge',async()=>{
 const base=createModel({getItem:()=>null,setItem:()=>{}}).getState(),item=activityNotice('refresh-before-visit','incoming_like');let visits=0,pages=0,releaseVisit,releasePage;
 const visitPending=new Promise(resolve=>{releaseVisit=resolve;}),pagePending=new Promise(resolve=>{releasePage=resolve;}),page={items:[item],total:1,unreadCount:1,newCount:3,visitThrough:'2026-11-19T11:00:00Z',offset:0,limit:50,hasMore:false};
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>({...base,unreadNotificationCount:1,newNotificationCount:3}),notifications:async()=>++pages===1?page:await pagePending,markNotificationsVisited:async()=>{visits++;return await visitPending;}}});
 await t.click({page:'notifications'});await settle();assert.equal(visits,1);const refreshing=t.ui.render();await settle();
 releaseVisit({newCount:0,visitedAt:page.visitThrough});await settle();assert.equal(t.document.getElementById('notifications-top-count').hidden,true);
 releasePage(page);await refreshing;await settle();assert.equal(t.ui.getModelState().newNotificationCount,0);assert.equal(t.document.getElementById('notifications-top-count').hidden,true);assert.equal(visits,1);
});

test('a delayed visit receipt cannot clear a newer event observed after the server recorded the visit',async()=>{
 const base=createModel({getItem:()=>null,setItem:()=>{}}).getState(),item=activityNotice('after-visit','incoming_like'),through='2026-11-19T11:00:00.123900Z';let newCount=3,visitedAt='2026-11-19T11:00:00.123100Z',release;
 const pending=new Promise(resolve=>{release=resolve;}),t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>({...base,newNotificationCount:newCount,notificationLastVisitAt:visitedAt}),notifications:async()=>({items:[item],total:1,unreadCount:1,newCount,visitedAt,visitThrough:through,offset:0,limit:50,hasMore:false}),markNotificationsVisited:async()=>{visitedAt=through;newCount=0;return await pending;}}});
 await t.click({page:'notifications'});await settle();newCount=1;await t.ui.render();assert.equal(t.ui.getModelState().newNotificationCount,1,'A newer microsecond boundary replaces the old count even within one millisecond');
 release({newCount:0,visitedAt:through});await settle();assert.equal(t.ui.getModelState().newNotificationCount,1);assert.equal(t.document.getElementById('notifications-top-count').textContent,'1 új');assert.equal(t.ui.getModelState().notificationLastVisitAt,through);
});

test('a late older menu-visit receipt cannot overwrite the newer opening or a changed session',async()=>{
 const base=createModel({getItem:()=>null,setItem:()=>{}}).getState(),item=activityNotice('visit-race','incoming_like');let visits=0,releaseFirst,visitedAt=null;
 const firstPending=new Promise(resolve=>{releaseFirst=resolve;}),t=await setup({hosted:true,authenticated:true,regionStorage:{'otthonra.api':'visit-account'},apiOverrides:{getState:async()=>({...base,newNotificationCount:3,notificationLastVisitAt:visitedAt}),notifications:async()=>({items:[item],total:1,unreadCount:1,newCount:3,visitedAt,visitThrough:visits?'2026-11-19T12:00:00Z':'2026-11-19T11:00:00Z',offset:0,limit:50,hasMore:false}),markNotificationsVisited:async({through})=>{if(++visits===1)return await firstPending;visitedAt=through;return{newCount:0,visitedAt};}}});
 await t.click({page:'notifications'});await settle();await t.click({page:'settings'});await t.click({page:'notifications'});await settle();assert.equal(visits,2);assert.equal(t.ui.getModelState().newNotificationCount,0);
 releaseFirst({newCount:2,visitedAt:'2026-11-19T11:00:00Z'});await settle();assert.equal(t.ui.getModelState().newNotificationCount,0);assert.equal(t.document.getElementById('notifications-top-count').hidden,true);
 let releaseChanged;const changedPending=new Promise(resolve=>{releaseChanged=resolve;});t.model.markNotificationsVisited=async()=>await changedPending;
 await t.click({page:'settings'});await t.click({page:'notifications'});await settle();t.regionStorage.set('otthonra.api','different-session');releaseChanged({newCount:0,visitedAt:'2026-11-19T12:00:00Z'});await settle();assert.equal(t.ui.getModelState().newNotificationCount,3,'An old-session write must not mutate client state');
});

test('profile deletion tells users it cannot be restored while preserving existing matched history',async()=>{
 const t=await setup();await t.click({page:'properties'});await t.click({action:'delete',kind:'property',id:'own-p1'});const html=t.document.getElementById('modal-root').innerHTML;assert.match(html,/Törlöd ezt a profilt\?/);assert.match(html,/nem állítható vissza/);assert.match(html,/korábbi párosítások és beszélgetések megmaradnak/);assert.doesNotMatch(html,/Archivál|archivál/);assert.match(html,/>Törlés<\/button>/);const before=t.model.matches().map(item=>item.id);await t.click({action:'confirm-delete',kind:'property',id:'own-p1'});assert.equal(t.model.getState().properties.find(item=>item.id==='own-p1').archived,true);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/data-action="edit" data-kind="property" data-id="own-p1"/);assert.deepEqual(t.model.matches().map(item=>item.id),before);assert.match(t.document.getElementById('toast').textContent,/töröltük/);
});
test('refund ledger and saved paid interest show the credited amount without hiding the original like',async()=>{
 const state=createModel({getItem:()=>null,setItem:()=>{}}).getState();state.decisions=[{id:'refunded',actorKind:'search',actorId:'own-s1',propertyId:'p1',searchId:'own-s1',liked:true,charged:1,createdAt:'2026-10-01T00:00:00Z',refundedAt:'2026-10-15T00:00:00Z',property:{id:'p1',ownerId:'u1',ownerAccountType:'private',title:'Visszatérített otthon',city:'Budapest',price:70,area:60,rooms:2,images:[]}}];state.matches=[];state.ledger=[{id:'refund-ledger',kind:'like_refund',amount:1,description:'Kreditvisszatérítés: 14 napig nem érkezett válasz.',createdAt:'2026-10-15T00:00:00Z'}];const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>state,matches:async()=>[],outgoingRequests:async()=>({active:state.active,items:[{...state.decisions[0].property,kind:'property',pair:{propertyId:'p1',searchId:'own-s1'},score:100,isExact:true,myDecision:'liked',outgoingDecisionId:'refunded',sentAt:state.decisions[0].createdAt,likedAt:state.decisions[0].createdAt,refundedAt:state.decisions[0].refundedAt,refundedCredits:1,charged:1}],total:1,hasMore:false,likeCost:0})}});await t.click({action:'tab',tab:'liked'});let html=t.document.getElementById('app').innerHTML;assert.match(html,/Lejárt: <time datetime="2026-10-15T00:00:00.000Z">/);assert.match(html,/\+1 kredit visszatérítve/);assert.match(html,/Visszatérített otthon/);await t.click({page:'credits'});html=t.document.getElementById('app').innerHTML;assert.match(html,/14 nap után visszatérítve/);assert.match(html,/\+1 kredit/);
});

test('public and authentication routes cannot act on a hidden paid discovery candidate',async()=>{
 const t=await setup();await t.click({action:'activate-one',kind:'property',id:'own-p1'});const before=t.model.getState();
 for(const route of ['landing','map-search','login','register']){
  if(route==='landing')await t.click({action:'landing'});else if(route==='map-search')await t.click({action:'landing-map'});else await t.click({action:'auth-mode',mode:route});
  for(const key of ['ArrowLeft','ArrowRight'])await t.document.handlers.keydown({key,target:{closest:()=>null},preventDefault(){}});
  await t.click({action:'like'});assert.deepEqual(t.model.getState(),before,'A hidden candidate must never make a decision or spend credits');
 }
});

test('a delayed auth route event preserves entered registration details while browser navigation still switches forms',async()=>{
 const t=await setup({hosted:true});await t.click({action:'auth-mode',mode:'register'});
 t.document.getElementById('f-name').value='Teszt Név';t.document.getElementById('f-email').value='teszt@example.test';
 t.windowEvents.hashchange();await settle();assert.equal(t.document.getElementById('f-name').value,'Teszt Név');assert.equal(t.document.getElementById('f-email').value,'teszt@example.test');
 t.ctx.location.hash='#login';t.windowEvents.hashchange();await settle();assert.equal(t.document.getElementById('f-name'),null);assert.ok(t.document.getElementById('hosted-auth-form'));
});

function partialOnlyFixture(){return accountFixture(raw=>{
 raw.matches=[];raw.decisions=[];raw.reports=[];
 raw.properties=raw.properties.filter(item=>item.ownerId==='me'||['p1','p2'].includes(item.id));
 Object.assign(raw.searches.find(item=>item.id==='own-s1'),{minPrice:null,maxPrice:40,minArea:50,maxArea:85,minRooms:2,maxRooms:4,conditions:[],buildings:[],heatingTypes:[],balcony:false,elevator:false});
});}

async function bufferedDiscoveryFixture({size=80,hasApproximate=false,captureTimers=false}={}){
 const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState(),seed=local.feed()[0],calls={state:0,feed:0,pending:0,writes:0},decided=new Set();let held=null,phase='fresh',failed=false;
 const rows=(active=local.getState().active)=>Array.from({length:size},(_,index)=>({...seed,id:`${phase}-${active.id}-${index}`,title:`${phase} ajánlat ${index}`,likedYou:false,pair:{propertyId:`${phase}-${active.id}-${index}`,searchId:active.id}})).filter(item=>!decided.has(JSON.stringify(item.pair)));
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',regionStorage:{'otthonra.api':'buffer-session'},captureTimers,apiOverrides:{
  getState:()=>{calls.state++;return local.getState();},activate:(kind,id)=>local.activate(kind,id),pendingFeedback:()=>{calls.pending++;return null;},
  recommendations:options=>{calls.feed++;const active={...local.getState().active},exact=rows(active).slice(0,50),partial=hasApproximate?[{...seed,id:`partial-${active.id}`,title:'Automatikus részleges ajánlat',score:75,isExact:false,likedYou:false,pair:{propertyId:`partial-${active.id}`,searchId:active.id}}].filter(item=>!decided.has(JSON.stringify(item.pair))):[],snapshot={active,items:exact.length?exact:partial,stage:exact.length?'exact':partial.length?'approximate':'empty',hasApproximate};if(held){const hold=held;held=null;hold.started=true;return hold.promise.then(()=>snapshot);}return snapshot;},
  decide:async(item,liked)=>{calls.writes++;if(failed)throw Object.assign(new Error('Átmeneti mentési hiba'),{status:503});decided.add(JSON.stringify(item.pair));return{match:null,matchId:null,recorded:true,matchCreated:false,charged:0,credits:91,feedbackPrompt:null};}
 }});
 return{...t,local,calls,decided,rows,hold(){let release;const value={started:false,promise:new Promise(resolve=>{release=resolve;}),release:()=>release()};held=value;return value;},setPhase(value){phase=value;},setFailed(value){failed=value;}};
}

test('buffered discovery consumes acknowledged cards without account, feed or pending-feedback reads and refills one full low-water batch',async()=>{
 const t=await bufferedDiscoveryFixture(),initial={...t.calls};
 for(let index=0;index<39;index++)await t.click({action:'pass'});
 assert.deepEqual(t.calls,{...initial,writes:39},'The first39 decisions need only their mutation receipts');assert.equal(t.ui.getRecommendations().length,11);assert.equal(t.ui.getModelState().credits,91,'The returned total balance is authoritative');
 const hold=t.hold();await t.click({action:'pass'});await settle();assert.ok(hold.started);assert.equal(t.calls.feed,initial.feed+1);assert.equal(t.ui.getRecommendations()[0].title,'fresh ajánlat 40');
 await t.click({action:'pass'});assert.equal(t.ui.getRecommendations()[0].title,'fresh ajánlat 41','The next cached card remains usable while the refill is held');assert.equal(t.calls.feed,initial.feed+1,'A second low-water click shares the same flight');
 hold.release();await settle();assert.equal(t.ui.getRecommendations().length,39);assert.equal(t.ui.getRecommendations()[0].title,'fresh ajánlat 41');assert.equal(new Set(t.ui.getRecommendations().map(item=>item.id)).size,39,'Queued and newly consumed cards are deduplicated against the late snapshot');
 assert.equal(t.calls.state,initial.state);assert.equal(t.calls.pending,initial.pending);assert.equal(t.document.getElementById('workspace-refresh-status').hidden,true);
});

test('a new mutual connection removes sibling recommendations and a late refill cannot restore them on either profile axis',async context=>{
 for(const kind of ['search','property'])await context.test(kind,async()=>{
  const local=createModel({getItem:()=>null,setItem(){}});if(kind==='property')local.activate(kind,'own-p1');
  const snapshot=local.getState(),active={...snapshot.active},seed=local.feed()[0],ownerId='new-counterparty',decided=new Set(),calls={state:0,feed:0,pending:0,writes:0};let releaseRefill;
  const rows=Array.from({length:80},(_,index)=>({...seed,id:'connection-queue-'+index,title:'Önálló ajánlat '+index,ownerId:[40,41,43].includes(index)?ownerId:'unrelated-owner-'+index,likedYou:index===40,pair:kind==='search'?{propertyId:'connection-queue-'+index,searchId:active.id}:{propertyId:active.id,searchId:'connection-queue-'+index}}));
  const own=snapshot[kind==='search'?'searches':'properties'].find(item=>item.id===active.id);
  const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{
   getState:()=>{calls.state++;return snapshot;},pendingFeedback:()=>{calls.pending++;return null;},
   recommendations:()=>{calls.feed++;const page={active,stage:'exact',items:rows.filter(item=>!decided.has(item.id)).slice(0,50)};return calls.feed===2?new Promise(resolve=>{releaseRefill=()=>resolve(page);}):page;},
   decide:(item,liked)=>{calls.writes++;decided.add(item.id);const matchCreated=liked&&item.id===rows[40].id,match=matchCreated?{id:'new-connection-queue-match',property:kind==='search'?item:own,search:kind==='search'?own:item,partner:{id:ownerId,firstName:'Új',lastName:'Kapcsolat',email:'new@example.test',phone:'+36305550123'},messages:[],unread:0,seenAt:null}:null;return {recorded:true,matchCreated,match,matchId:match?.id||null,charged:0,credits:91,feedbackPrompt:null};}
  }}),baseline={...calls};
  for(let index=0;index<40;index++)await t.click({action:'pass'});
  assert.equal(calls.feed,baseline.feed+1,'Only the ordinary low-water threshold starts a feed read');assert.equal(typeof releaseRefill,'function');assert.equal(t.ui.getRecommendations()[0].id,rows[40].id);
  await t.click({action:'like'});assert.equal(t.ui.getRecommendations()[0].id,rows[42].id,'An unrelated owner remains actionable immediately');
  assert.ok(t.ui.getRecommendations().every(item=>item.ownerId!==ownerId),'Already buffered siblings disappear with the mutual receipt');
  assert.equal(calls.feed,baseline.feed+1,'Creating the connection shares the existing refill rather than requesting another page');
  await t.click({action:'close'});releaseRefill();await settle();
  const queue=t.ui.getRecommendations();assert.equal(queue[0].id,rows[42].id);assert.ok(queue.some(item=>item.id===rows[44].id));assert.ok(queue.every(item=>item.ownerId!==ownerId),'The pre-match refill snapshot cannot put siblings back');
  assert.equal(calls.state,baseline.state);assert.equal(calls.pending,baseline.pending);assert.equal(calls.feed,baseline.feed+1);assert.equal(calls.writes,41);
 });
});

test('buffered discovery automatically continues after a short exact batch and leaves a rejected write on its current card',async()=>{
 const t=await bufferedDiscoveryFixture({size:3,hasApproximate:true}),initial={...t.calls},first=t.ui.getRecommendations()[0].id;
 t.setFailed(true);await t.click({action:'pass'});assert.equal(t.ui.getRecommendations()[0].id,first);assert.equal(t.document.getElementById('toast').textContent,'Átmeneti mentési hiba');assert.deepEqual(t.calls,{...initial,writes:1},'A failed mutation neither consumes nor triggers reads');
 t.setFailed(false);for(let index=0;index<3;index++)await t.click({action:'pass'});
 await settle();assert.equal(t.ui.getRecommendations().length,1);assert.equal(t.ui.getRecommendations()[0].title,'Automatikus részleges ajánlat');assert.equal(t.calls.feed,initial.feed+1,'Exact exhaustion fetches one partial batch without another user action');assert.equal(t.calls.state,initial.state);assert.equal(t.calls.pending,initial.pending);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Elfogytak a tökéletes egyezések|data-action="approximate-accept"/);
 await t.click({action:'pass'});await settle();assert.equal(t.ui.getRecommendations().length,0);assert.equal(t.calls.feed,initial.feed+1,'A short exhausted partial batch does not trigger a repeat request');assert.match(t.document.getElementById('app').innerHTML,/Egyelőre minden, a keresésed alapján szóba jöhető ingatlant végignéztél|Még nincs a keresésed alapján szóba jöhető ingatlan/);
});

test('a late exact refill whose snapshot was consumed continues once into partial discovery',async()=>{
 const t=await bufferedDiscoveryFixture({size:50,hasApproximate:true}),initial={...t.calls};
 for(let index=0;index<39;index++)await t.click({action:'pass'});
 const hold=t.hold();for(let index=39;index<50;index++)await t.click({action:'pass'});
 assert.equal(hold.started,true);assert.equal(t.ui.getRecommendations().length,0);assert.equal(t.document.getElementById('candidate'),null);assert.equal(t.calls.feed,initial.feed+1,'Draining the cached tail shares its held exact refill');
 hold.release();await settle();
 assert.equal(t.ui.getRecommendations().length,1);assert.equal(t.ui.getRecommendations()[0].title,'Automatikus részleges ajánlat');assert.equal(t.ui.getRecommendationPage().stage,'approximate');assert.equal(t.calls.feed,initial.feed+2,'A consumed nonempty exact snapshot triggers exactly one automatic partial read');assert.equal(t.calls.state,initial.state);assert.equal(t.calls.pending,initial.pending);assert.equal(t.calls.writes,50,'A phase transition never records an extra decision');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/approximate-accept|Elfogytak a tökéletes egyezések/);
 await t.click({action:'pass'});await settle();assert.equal(t.ui.getRecommendations().length,0);assert.equal(t.calls.feed,initial.feed+2,'Exhausting the final short partial batch does not poll again');
});

test('buffered discovery resumes an emptied queue after a late refill without replacing an unrelated modal',async()=>{
 const t=await bufferedDiscoveryFixture(),initial={...t.calls};for(let index=0;index<39;index++)await t.click({action:'pass'});
 const hold=t.hold();for(let index=39;index<50;index++)await t.click({action:'pass'});assert.ok(hold.started);assert.equal(t.ui.getRecommendations().length,0);assert.equal(t.document.getElementById('candidate'),null);
 t.ui.openModal('<h2>Az aktuális feltételeim</h2>');const modal=t.document.querySelector('.modal');hold.release();await settle();assert.equal(t.document.querySelector('.modal'),modal);assert.equal(t.ui.getRecommendations()[0].title,'fresh ajánlat 50');assert.equal(t.document.getElementById('candidate'),null,'The background result leaves the underlying working overlay mounted');
 await t.click({action:'close'});await settle();assert.ok(t.document.getElementById('candidate'));assert.match(t.document.getElementById('app').innerHTML,/fresh ajánlat 50/);assert.equal(t.calls.state,initial.state);assert.equal(t.calls.pending,initial.pending);assert.equal(t.calls.feed,initial.feed+1,'Closing the overlay paints cached results without another read');
});

test('buffered discovery defers newly arrived exact cards until a safe decision boundary in automatic partial discovery',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),seed=local.feed()[0],active={...local.getState().active},calls={state:0,pending:0,feed:0,writes:0};let enabled=false;
 const partial=Array.from({length:60},(_,index)=>({...seed,id:'partial-buffer-'+index,title:'Részleges ajánlat '+index,isExact:false,score:80,likedYou:false,pair:{propertyId:'partial-buffer-'+index,searchId:active.id}})),decided=new Set(),exact={...seed,id:'new-perfect-buffer',title:'Új tökéletes ajánlat',isExact:true,likedYou:false,pair:{propertyId:'new-perfect-buffer',searchId:active.id}};
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:()=>{calls.state++;return local.getState();},pendingFeedback:()=>{calls.pending++;return null;},recommendations:()=>{calls.feed++;if(enabled)return {active,items:decided.has(exact.id)?[]:[exact],stage:'exact',hasApproximate:true};return {active,items:partial.filter(item=>!decided.has(item.id)).slice(0,50),stage:'approximate',hasApproximate:true};},decide:async(item)=>{calls.writes++;decided.add(item.id);return {recorded:true,matchCreated:false,credits:24,charged:0,match:null,feedbackPrompt:null};}}});
 const baseline={...calls};for(let index=0;index<39;index++)await t.click({action:'pass'});enabled=true;await t.click({action:'pass'});await settle();
 assert.equal(calls.feed,baseline.feed+1);assert.equal(t.ui.getRecommendations()[0].id,'partial-buffer-40','A background phase change never replaces the card under the user');
 await t.click({action:'like'});assert.equal(calls.writes,40,'The next click reveals exact cards instead of posting a decision for a changed target');assert.equal(t.ui.getRecommendations()[0].id,exact.id);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Részleges egyezések:/);assert.equal(calls.state,baseline.state);assert.equal(calls.pending,baseline.pending);
});

test('buffered discovery retires a delayed refill after profile, criteria or authenticated-session changes',async context=>{
 for(const fence of ['profile','criteria','session'])await context.test(fence,async()=>{
  const t=await bufferedDiscoveryFixture();for(let index=0;index<39;index++)await t.click({action:'pass'});const hold=t.hold();await t.click({action:'pass'});assert.ok(hold.started);t.setPhase('replacement');
  if(fence==='profile')await t.click({action:'activate-one',kind:'search',id:'own-s2'});
  else if(fence==='criteria'){const search=t.local.getState().searches.find(item=>item.id==='own-s1');t.local.saveEntity('search',{...search,maxPrice:81},search.id);await t.ui.render();}
  else{t.regionStorage.set('otthonra.api','replacement-session');await t.ui.render();await settle();}
  const current=t.ui.getRecommendations().map(item=>item.id);assert.ok(current.length);assert.ok(current.every(id=>id.startsWith('replacement-')));hold.release();await settle();assert.deepEqual(t.ui.getRecommendations().map(item=>item.id),current,'A retired scoped response never restores an old queue');
 });
});

test('a late ordinary decision acknowledgement never rolls back a newer balance and reconciles only the compact account summary',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),seed=local.feed()[0];let snapshot=local.getState(),resolveAck,resolveSummary,decided=false;const calls={state:0,feed:0,summary:0,pending:0};
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:()=>{calls.state++;return snapshot;},pendingFeedback:()=>{calls.pending++;return null;},recommendations:()=>{calls.feed++;return{active:snapshot.active,items:decided?[{...seed,id:'second-receipt-card',pair:{propertyId:'second-receipt-card',searchId:snapshot.active.id}}]:[seed],stage:'exact'};},decide:()=>{decided=true;return new Promise(resolve=>{resolveAck=resolve;});},getProfileSummary:()=>{calls.summary++;return new Promise(resolve=>{resolveSummary=resolve;});}}});
 const deciding=t.click({action:'pass'});await settle();snapshot={...snapshot,user:{...snapshot.user},credits:124};await t.ui.render();const reads={...calls};
 resolveAck({recorded:true,matchCreated:false,charged:0,credits:24,matchId:null,match:null,feedbackPrompt:null});await deciding;await settle();assert.equal(t.ui.getModelState().credits,124,'The late pre-topup balance is never painted over the newer snapshot');assert.equal(calls.summary,1);assert.equal(calls.state,reads.state);assert.equal(calls.feed,reads.feed);assert.equal(calls.pending,reads.pending);
 const freshScope=t.ui.captureDecisionScope();assert.equal(t.ui.applyFinancialReceipt({credits:200},freshScope),true);resolveSummary({...snapshot,credits:124});await settle();assert.equal(t.ui.getModelState().credits,200,'A compact read begun before a later financial acknowledgement cannot roll its balance back');
});

test('a held decision acknowledgement cannot cancel the replacement criteria read or paint a false empty queue',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),seed=local.feed()[0];let snapshot=local.getState(),resolveAck,resolveRead,holdRead=false;
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:()=>holdRead?new Promise(resolve=>{resolveRead=resolve;}):snapshot,pendingFeedback:()=>null,recommendations:()=>({active:snapshot.active,items:[{...seed,title:snapshot.searches[0].title,pair:{propertyId:seed.pair.propertyId,searchId:snapshot.active.id}}],stage:'exact'}),decide:()=>new Promise(resolve=>{resolveAck=resolve;})}});
 const deciding=t.click({action:'pass'});await settle();const current=t.ui.getModelState();current.searches=current.searches.map(item=>item.id===current.active.id?{...item,maxPrice:81}:item);t.ui.markDiscoveryStale();
 // A criteria save invalidates the old generation before its own fresh read.
 // Exercise the real invalidation helper through an active-profile observation
 // in the replacement render, while its initial state read remains suspended.
 snapshot={...snapshot,searches:snapshot.searches.map(item=>item.id===snapshot.active.id?{...item,title:'Új feltételek',maxPrice:81}:item)};holdRead=true;const refreshing=t.ui.render();await settle();
 resolveAck({recorded:true,matchCreated:false,credits:24,charged:0,match:null,feedbackPrompt:null});await deciding;assert.match(t.document.getElementById('app').innerHTML,/Frissítjük az adatokat/);holdRead=false;resolveRead(snapshot);await refreshing;assert.match(t.document.getElementById('app').innerHTML,/Új feltételek/);assert.ok(t.document.getElementById('candidate'),'The valid newer read remains live after the old acknowledgement');
});

test('message consumers request only their required projection and preserve other cached conversations on exact thread reads',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),snapshot=local.getState(),rows=local.matches({activeOnly:true}),requests=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#matches',apiOverrides:{getState:()=>snapshot,matches:options=>{requests.push({...options,signal:undefined});const selected=rows.filter(row=>!options.matchId||row.id===options.matchId);return options.messageMode==='full'?selected:selected.map(row=>({...row,messages:[],messagesIncluded:false,...(options.messageMode==='latest'?{lastMessage:[...(row.messages||[])].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt))[0]||null}:{})}));}}});
 assert.equal(requests[0].messageMode,'none');assert.equal(t.document.getElementById('chat-form'),null);
 await t.ui.openMessagesList();assert.equal(requests.at(-1).messageMode,'latest');assert.equal(requests.at(-1).matchId,undefined);assert.equal(t.document.getElementById('chat-form'),null);assert.match(t.document.getElementById('app').innerHTML,/Szia Anna/);
 await t.ui.openConversation('m1');assert.equal(requests.at(-1).messageMode,'full');assert.equal(requests.at(-1).matchId,'m1');assert.equal(t.ui.getMatches().length,rows.length,'An exact thread read never deletes other summary rows');assert.ok(t.document.getElementById('chat-form'));
 await t.ui.openMessagesList();assert.equal(requests.at(-1).messageMode,'latest');assert.equal(t.ui.getMatches().find(row=>row.id==='m1').messages.length,0,'Returning to the list evicts full history instead of accumulating every visited chat');assert.equal(t.ui.getMatches().find(row=>row.id==='m1').lastMessage.text,rows.find(row=>row.id==='m1').messages.at(-1).text);await t.ui.openConversation('m2');assert.equal(t.ui.getMatches().find(row=>row.id==='m1').messages.length,0,'An exact second thread retains other rows only as summaries');assert.ok(t.ui.getMatches().filter(row=>row.messagesIncluded!==false).length<=1,'Only the currently open thread can retain full history');
});

test('a definite stale queued-card rejection refreshes only recommendations and never replays interest on the replacement',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),snapshot=local.getState(),seed=local.feed()[0],calls={state:0,pending:0,feed:0,writes:0};let rejected=false;
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:()=>{calls.state++;return snapshot;},pendingFeedback:()=>{calls.pending++;return null;},recommendations:()=>{calls.feed++;return{active:snapshot.active,items:[rejected?{...seed,id:'replacement-after-stale',title:'Aktuális ajánlat',pair:{propertyId:'replacement-after-stale',searchId:snapshot.active.id}}:seed],stage:'exact'};},decide:()=>{calls.writes++;rejected=true;throw Object.assign(new Error('Az ajánlat már nem elérhető.'),{status:400});}}});
 const initial={...calls},credits=t.ui.getModelState().credits;await t.click({action:'like'});assert.equal(calls.writes,1,'A confirmed rejection never replays the POST');assert.equal(calls.feed,initial.feed+1);assert.equal(calls.state,initial.state);assert.equal(calls.pending,initial.pending);assert.equal(t.ui.getModelState().credits,credits);assert.equal(t.ui.getRecommendations()[0].id,'replacement-after-stale');assert.match(t.document.getElementById('toast').textContent,/már nem elérhető/);
});

test('decision counters use authoritative changed fields and preserve newer read receipts during rare summary reconciliation',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),seed={...local.feed()[0],likedYou:true};let snapshot=local.getState(),summaryRelease;const active={...snapshot.active},calls={summary:0,state:0};snapshot={...snapshot,profileActivity:[{...active,pendingIncomingLikeCount:2,unseenMatchCount:3,unreadMessageCount:1}],pendingIncomingLikeCount:2,newNotificationCount:0,unreadNotificationCount:0,notificationLastVisitAt:null};
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:()=>{calls.state++;return snapshot;},recommendations:()=>({active,items:[seed],stage:'exact'}),getProfileSummary:()=>{calls.summary++;return new Promise(resolve=>{summaryRelease=resolve;});}}});
 const scope=t.ui.captureDecisionScope(seed),receipt={credits:24,recorded:true,matchCreated:true,activity:{...active,pendingIncomingLikeCount:1,unseenMatchCount:4},notificationSummary:{unreadCount:1,newCount:1,visitedAt:null}};assert.equal(t.ui.applyDecisionReceipt(receipt,scope),true);assert.equal(calls.summary,0,'A normal acknowledgement contains every changed counter');assert.equal(t.ui.getModelState().profileActivity[0].pendingIncomingLikeCount,1);assert.equal(t.ui.getModelState().profileActivity[0].unseenMatchCount,4);assert.equal(t.ui.getModelState().newNotificationCount,1);
 snapshot={...snapshot,user:{...snapshot.user},credits:124,profileActivity:[{...active,pendingIncomingLikeCount:0,unseenMatchCount:5,unreadMessageCount:1}],newNotificationCount:2,unreadNotificationCount:2};await t.ui.render();t.ui.applyDecisionReceipt(receipt,scope);await settle();assert.equal(calls.summary,1);assert.equal(t.ui.getModelState().credits,124);assert.equal(t.ui.getModelState().profileActivity[0].pendingIncomingLikeCount,0,'An older incoming-count receipt never decrements a newer snapshot again');assert.equal(t.ui.getModelState().profileActivity[0].unseenMatchCount,5,'An older match count cannot overwrite a newer snapshot');
 t.ui.applyMatchSeenReceipt([{id:'just-painted-later',seenAt:'2026-12-13T10:00:00Z'}],new Map([['just-painted-later',{profile:active,unseen:true}]]));t.ui.applyNotificationReceipt({id:'just-read-later',readAt:'2026-12-13T10:00:00Z',unreadCount:0});summaryRelease(snapshot);await settle();assert.equal(t.ui.getModelState().profileActivity[0].unseenMatchCount,4,'A newer explicit match-view receipt wins over an older compact read');assert.equal(t.ui.getModelState().unreadNotificationCount,0,'A newer notification read remains acknowledged');assert.equal(t.ui.getModelState().newNotificationCount,2,'Menu-visit counting stays independent of item reads');
});

test('optional activity receipt fields merge atomically and old partial receipts preserve known totals',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),active={...snapshot.active},seed=local.feed()[0];let reads=0;
 snapshot.profileActivity=[{...active,pendingIncomingLikeCount:4,unseenIncomingLikeCount:3,unseenMatchCount:2,totalMatchCount:7,unreadMessageCount:0,conversationCount:5}];
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:()=>{reads++;return structuredClone(snapshot);}}}),scope=t.ui.captureDecisionScope(seed),before={incoming:t.ui.profileCounterVersion(active,'incoming'),matches:t.ui.profileCounterVersion(active,'matches')};
 const receipt={recorded:false,activity:{...active,pendingIncomingLikeCount:3,unseenIncomingLikeCount:1,unseenMatchCount:4,totalMatchCount:8}};
 t.ui.applyDecisionReceipt(receipt,scope);let row=t.ui.getModelState().profileActivity[0];assert.equal(row.pendingIncomingLikeCount,3);assert.equal(row.unseenIncomingLikeCount,1);assert.equal(row.unseenMatchCount,4);assert.equal(row.totalMatchCount,8);for(const category of ['incoming','matches'])assert.equal(t.ui.profileCounterVersion(active,category),before[category]+1,'Primary and optional category fields share one atomic version');
 const late=structuredClone(snapshot),versions=new Map(Object.entries(before).map(([category,version])=>[JSON.stringify([snapshot.user.id,active.kind,active.id,category]),version]));t.ui.mergeProfileActivityRead(late,versions);assert.equal(late.profileActivity[0].unseenIncomingLikeCount,1);assert.equal(late.profileActivity[0].totalMatchCount,8,'A state read begun before the receipt cannot restore either extra field');
 const partial=t.ui.captureDecisionScope(seed);t.ui.applyDecisionReceipt({recorded:false,activity:{...active,pendingIncomingLikeCount:2,unseenMatchCount:3}},partial);row=t.ui.getModelState().profileActivity[0];assert.equal(row.unseenIncomingLikeCount,1);assert.equal(row.totalMatchCount,8);assert.equal(row.conversationCount,5);assert.equal(reads,1,'Optional counters never require another account read');
});

test('the first acknowledged message starts exactly one conversation and fences older activity summaries',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),rows=local.matches({activeOnly:true}),match=rows[0];let reads=0;
 match.messages=[];match.messagesIncluded=true;delete match.lastMessage;match.unread=0;const row=snapshot.profileActivity.find(item=>item.kind===snapshot.active.kind&&item.id===snapshot.active.id);row.unreadMessageCount=0;row.conversationCount=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/'+match.id,captureAnimationFrames:true,apiOverrides:{getState:()=>{reads++;return structuredClone(snapshot);},matches:()=>structuredClone(rows)}}),composer={...t.ui.captureDecisionScope(),matchId:match.id},version=t.ui.profileCounterVersion(snapshot.active,'messages'),initialReads=reads;
 const message={id:'first-conversation-receipt',matchId:match.id,senderId:snapshot.user.id,text:'Szeretnék érdeklődni.',createdAt:'2026-12-13T10:00:00Z',readAt:null};assert.equal(t.ui.acceptSentMessage(composer,message),true);assert.equal(t.ui.getModelState().profileActivity.find(item=>item.id===snapshot.active.id).conversationCount,1);assert.equal(t.ui.profileCounterVersion(snapshot.active,'messages'),version+1);
 t.ui.acceptSentMessage(composer,message);t.ui.acceptSentMessage(composer,{...message,id:'second-conversation-receipt',text:'Mikor nézhetném meg?',createdAt:'2026-12-13T10:01:00Z'});assert.equal(t.ui.getModelState().profileActivity.find(item=>item.id===snapshot.active.id).conversationCount,1,'Replayed receipts and later messages cannot create additional chats');assert.equal(t.ui.profileCounterVersion(snapshot.active,'messages'),version+1);assert.equal(t.ui.getMatches().find(item=>item.id===match.id).messages.length,2);
 const late=structuredClone(snapshot),versions=new Map([[JSON.stringify([snapshot.user.id,snapshot.active.kind,snapshot.active.id,'messages']),version]]);t.ui.mergeProfileActivityRead(late,versions);assert.equal(late.profileActivity.find(item=>item.id===snapshot.active.id).conversationCount,1);assert.equal(reads,initialReads,'Starting a chat patches its local count without account/profile reloads');
});

test('thin or unknown conversation histories cannot invent new conversation totals from a send receipt',async context=>{
 for(const field of ['thin-history','unknown-total'])await context.test(field,async()=>{
  const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),rows=local.matches({activeOnly:true}),match=rows[0];match.messages=[];delete match.lastMessage;match.messagesIncluded=field!=='thin-history';const row=snapshot.profileActivity.find(item=>item.id===snapshot.active.id);if(field==='unknown-total')delete row.conversationCount;else row.conversationCount=4;
  const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:()=>structuredClone(snapshot),matches:()=>structuredClone(rows)}});await t.click({page:'matches'});const version=t.ui.profileCounterVersion(snapshot.active,'messages'),composer={...t.ui.captureDecisionScope(),matchId:match.id};t.ui.acceptSentMessage(composer,{id:'unknown-history-send',matchId:match.id,senderId:snapshot.user.id,text:'Szeretnék érdeklődni.',createdAt:'2026-12-13T10:00:00Z'});const current=t.ui.getModelState().profileActivity.find(item=>item.id===snapshot.active.id);assert.equal(current.conversationCount,field==='unknown-total'?undefined:4);assert.equal(t.ui.profileCounterVersion(snapshot.active,'messages'),version);
 });
});

test('insufficient-credit recovery reads only the compact account summary rather than owned profiles',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}});local.activate('property','own-p1');const snapshot=local.getState(),calls={state:0,summary:0,writes:0};
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:()=>{calls.state++;return snapshot;},decide:()=>{calls.writes++;throw Object.assign(new Error('Nincs elegendő kredit.'),{status:402});},getProfileSummary:()=>{calls.summary++;return {...snapshot,credits:0};}}});
 const initial=calls.state;await t.click({action:'like'});assert.equal(calls.writes,1);assert.equal(calls.summary,1);assert.equal(calls.state,initial);assert.equal(t.ui.getModelState().credits,0);assert.match(t.document.getElementById('modal-root').innerHTML,/Kreditekre van szükséged/);
});

test('returning to discovery fetches an invalidated queue once but does not refresh for presentation-only changes',async()=>{
 const t=await bufferedDiscoveryFixture({size:3}),initial={...t.calls},first=t.ui.getRecommendations()[0].id;
 const own=t.ui.getModelState().searches.find(item=>item.id===t.ui.getModelState().active.id);own.title='Másik rövid cím';own.description='Új nyilvános leírás';await t.ui.repaintCachedDiscovery();assert.equal(t.calls.feed,initial.feed);assert.equal(t.ui.getRecommendations()[0].id,first,'Names and descriptions do not change eligibility/ranking');
 t.ui.markDiscoveryStale();assert.equal(t.ui.getRecommendationPage(),null);await t.ui.repaintCachedDiscovery();assert.equal(t.calls.feed,initial.feed+1,'A reset page is loaded once rather than reported as exhausted');assert.ok(t.document.getElementById('candidate'));assert.equal(t.calls.state,initial.state);assert.equal(t.calls.pending,initial.pending);
 const current=t.ui.getModelState().searches.find(item=>item.id===own.id);current.maxPrice=123;await t.ui.repaintCachedDiscovery();assert.equal(t.calls.feed,initial.feed+2,'A fresh public-detail snapshot with changed criteria invalidates the old buffer');assert.ok(t.document.getElementById('candidate'));assert.equal(t.calls.state,initial.state);
});

test('an external active-profile change retires the old composer and reissues the parallel match read for the new profile',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState(),oldRows=local.matches({activeOnly:true});let changed=false,afterChange=0,resolveNew;const requests=[];
 const property=baseline.properties.find(item=>item.id==='own-p1'),search={...oldRows[0].search,id:'external-foreign-search',ownerId:'external-foreign-owner',title:'Külső kereső'},message={id:'external-new-chat-message',senderId:search.ownerId,text:'Az új aktív ingatlan üzenete',createdAt:'2026-12-13T10:00:00Z',readAt:null},newMatch={...oldRows[0],id:'external-new-chat',property,search,partner:{...oldRows[0].partner,id:search.ownerId},messages:[],messagesIncluded:false,lastMessage:message,unread:1};
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/m1',apiOverrides:{getState:()=>changed?{...baseline,user:{...baseline.user},active:{kind:'property',id:property.id}}:baseline,matches:options=>{requests.push({...options,signal:undefined});if(!changed)return oldRows.filter(row=>!options.matchId||row.id===options.matchId);afterChange++;return afterChange===1?oldRows:new Promise(resolve=>{resolveNew=()=>resolve([newMatch]);});}}});
 const composer=t.document.getElementById('chat-form');assert.ok(composer);t.model.userId=baseline.user.id;t.model.active={...baseline.active};changed=true;const refreshing=t.ui.render({preserve:true});await settle();assert.equal(afterChange,2,'Only the rare active-profile race needs a replacement match query');assert.equal(composer.dataset.retired,'true','The old send target is retired while the new profile read is still loading');assert.equal(requests.at(-1).messageMode,'latest');assert.equal(requests.at(-1).matchId,undefined);resolveNew();await refreshing;assert.equal(t.ctx.location.hash,'#messages');assert.match(t.document.getElementById('app').innerHTML,/Az új aktív ingatlan üzenete/);assert.equal(t.ui.getMatches().length,1);assert.equal(t.ui.getMatches()[0].id,newMatch.id);assert.equal(t.document.getElementById('chat-form'),null);
});

test('partial recommendations appear automatically without consuming or billing an undecided candidate',async()=>{
 const t=await setup({initialRaw:partialOnlyFixture()}),before=t.model.getState();
 const eligiblePartial=t.model.feed();assert.equal(eligiblePartial.length,2);assert.ok(eligiblePartial.every(item=>item.score>=20&&item.score<100&&!item.isExact),'The fixture contains eligible partial matches above the discovery relevance floor');
 assert.ok(t.document.getElementById('candidate'));assert.doesNotMatch(t.document.getElementById('app').innerHTML,/matching-stage|Részleges egyezések:/);
 assert.doesNotMatch(t.document.getElementById('app').innerHTML,/approximate-accept|approximate-decline|Elfogytak a tökéletes egyezések|Csak tökéletes egyezések/);
 await t.ui.render();assert.deepEqual(t.model.getState(),before);assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 const candidate=t.model.feed()[0];await t.click({action:'pass'});
 assert.ok(t.model.getState().decisions.some(item=>item.propertyId===candidate.id&&item.actorKind==='search'&&item.liked===false));
});

test('automatic partial discovery refreshes when the active profile or its criteria change',async()=>{
 const t=await setup({initialRaw:partialOnlyFixture()});assert.ok(t.document.getElementById('candidate'));
 await t.click({action:'activate-one',kind:'search',id:'own-s2'});
 await t.click({action:'activate-one',kind:'search',id:'own-s1'});assert.ok(t.document.getElementById('candidate'));assert.doesNotMatch(t.document.getElementById('app').innerHTML,/matching-stage|Részleges egyezések:/);
 const search=t.model.getState().searches.find(item=>item.id==='own-s1');t.model.saveEntity('search',{...search,maxPrice:41},search.id);await t.ui.render();
 const changedPartial=t.model.feed();assert.equal(changedPartial.length,2);assert.ok(changedPartial.every(item=>item.score>=20&&item.score<100&&!item.isExact),'Editing preserves eligible partial matches with fresh scores');
 assert.ok(t.document.getElementById('candidate'));assert.doesNotMatch(t.document.getElementById('app').innerHTML,/matching-stage|Részleges egyezések:/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/approximate-accept|Elfogytak a tökéletes egyezések/);
});

test('zero-percent partial cards stay zero and describe deviations without positive hardcoded tags',async()=>{
 const seed=createModel({getItem:()=>null,setItem:()=>{}}).feed()[0];
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{recommendations:()=>({items:[{...seed,score:0,isExact:false,reasons:['Az ár meghaladja a keretet'],matchDetails:[]}],stage:'approximate'})}});
 const html=t.document.getElementById('app').innerHTML;
 assert.match(html,/class="match-score-value">0%<\/span><small class="match-score-label">egyezés/);assert.doesNotMatch(html,/97%|Árkereten belül|Kedvenc környékeden/);assert.match(html,/Az ár meghaladja a keretet/);
});

test('a late automatic partial response cannot transfer recommendations to another active profile',async()=>{
 const local=createModel({getItem:()=>JSON.stringify(partialOnlyFixture()),setItem:()=>{}}),seed=local.feed()[0];let release,held=false;
 const pending=new Promise(resolve=>{release=resolve;});
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:()=>local.getState(),activate:(kind,id)=>local.activate(kind,id),recommendations:()=>{
  const active={...local.getState().active};if(active.id==='own-s2')return {active,items:[],stage:'empty'};
  const snapshot={active,items:[{...seed,score:75,isExact:false}],stage:'approximate'};return held?pending.then(()=>snapshot):snapshot;
 }}});
 held=true;t.ui.markDiscoveryStale();const loading=t.ui.render();await settle();local.activate('search','own-s2');await t.ui.render();release();await loading;
 assert.equal(t.ui.getModelState().active.id,'own-s2');assert.equal(t.document.getElementById('candidate'),null);assert.match(t.document.getElementById('app').innerHTML,/Egyelőre minden, a keresésed alapján szóba jöhető ingatlant végignéztél|Még nincs a keresésed alapján szóba jöhető ingatlan/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/approximate-accept/);
});

test('search specialization stays on seller recommendations and is omitted from owned search cards',async()=>{
 const t=await setup();await t.click({action:'activate-one',kind:'property',id:'own-p1'});assert.match(t.document.getElementById('app').innerHTML,/class="focus-score-value">[\d,]+%<\/span><small class="focus-score-label">fókuszált keresés<\/small>/);
 await t.click({page:'searches'});assert.doesNotMatch(t.document.getElementById('app').innerHTML,/focus-score-value|focus-score-label/,'Own search cards omit the recommendation-only focus badge');
});


test('discovery shows concise fulfilled conditions and only the other party value for unmet conditions',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),seed=local.feed()[0],matchDetails=[
  {key:'rooms',label:'Szobaszám',expected:'legalább 3 szoba',actual:'2 szoba',matches:false},
  {key:'area',label:'Alapterület',expected:'50–80 m²',actual:'65 m²',matches:true},
  {key:'price',label:'Ár',expected:'legfeljebb 85 M Ft',actual:'72,9 M Ft',matches:true},
  {key:'building',label:'Falazat',expected:'Tégla <és> kő',actual:'Panel',matches:false},
  {key:'location',label:'Helyszín',expected:'PRIVATE-LOCATION',actual:'PRIVATE-LOCATION',matches:true},
  {key:'type',label:'Ingatlantípus',expected:'PRIVATE-TYPE',actual:'PRIVATE-TYPE',matches:true}];
 for(const kind of ['property','search']){
  const own=local.getState();own.active={kind:kind==='property'?'search':'property',id:kind==='property'?'own-s1':'own-p1'};
  const card={...seed,kind,score:77,isExact:false,ownerFirstName:'Anna <teszt>',matchDetails};
  const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:()=>own,recommendations:()=>({items:[card],stage:'approximate'})}});
  const html=t.ui.matchingTags(card);
  assert.match(html,kind==='search'?/Nem teljesülő feltételek/:/Az elképzeléseidtől eltérő paraméterek/);assert.match(html,/Teljesülő feltételek/);
  assert.match(html,/Árban megfelelő/);assert.match(html,/Megfelelő alapterület/);
  assert.doesNotMatch(html,/PRIVATE-LOCATION|PRIVATE-TYPE|data-criterion="(?:location|type)"/);
  assert.doesNotMatch(html,/50–80|65 m²|85 M Ft|72,9 M Ft|Keresés:|Ingatlan:/,'Fulfilled criteria never repeat detailed bounds or listing values');
  assert.match(html,/criterion-passed/);assert.match(html,/criterion-different/);
  if(kind==='property'){
   assert.match(html,/2 szoba/);assert.match(html,/Panel/);
   assert.doesNotMatch(html,/legalább 3 szoba|Tégla/,'A buyer sees only the foreign property values, not their own search');
  }else{
   assert.match(html,/legalább 3 szoba/);assert.match(html,/Tégla &lt;és&gt; kő/);
   assert.doesNotMatch(html,/2 szoba|Panel|<és>/,'A seller sees only the foreign search values, escaped as plain text');
  }
  assert.match(t.document.getElementById('app').innerHTML,/owner-first-name[^"]*"[^>]*>Hirdető/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Anna <teszt>|Anna &lt;teszt&gt;/,'Unsafe identity strings are replaced with a neutral public name');
 }
});

test('all floor constraints form one concise condition and any floor failure marks only that group as unsuitable',async()=>{
 const t=await setup(),keys=['floor','excludeGroundFloorAndBelow','excludeTopFloor','atticPreference'];
 for(const kind of ['property','search'])for(const failed of [null,...keys]){
  const matchDetails=keys.map(key=>({key,label:'PRIVATE-FLOOR-LABEL',expected:'PRIVATE-REQUESTED-FLOOR',actual:'PRIVATE-PROPERTY-FLOOR',matches:key!==failed}));
  matchDetails.push({key:'elevator',label:'Lift',expected:'Szükséges',actual:'Van',matches:true});
  const html=t.ui.matchingTags({kind,isExact:!failed,matchDetails});
  assert.equal((html.match(/data-criterion="floor"/g)||[]).length,1);
  assert.match(html,failed?/Nem megfelelő emelet/:/Megfelelő emelet/);
  assert.doesNotMatch(html,/PRIVATE-|data-criterion="(?:excludeGroundFloorAndBelow|excludeTopFloor|atticPreference)"/);
  assert.match(html,/Van lift/,'The separate lift requirement remains visible');
 }
 for(const key of keys){
  const html=t.ui.matchingTags({kind:'property',isExact:false,matchDetails:[{key,label:'Emeletfeltétel',matches:false,expected:'PRIVATE-EXPECTATION',actual:'PRIVATE-ACTUAL'}]});
  assert.match(html,/Nem megfelelő emelet/);assert.doesNotMatch(html,/PRIVATE-/);
 }
});

test('hard-only match details do not produce a fulfilled condition section or revive legacy hard-gate reasons',async()=>{
 const t=await setup(),card={kind:'property',isExact:true,reasons:['Megfelelő elhelyezkedés','Megfelelő ingatlantípus'],matchDetails:[
  {key:'location',label:'Helyszín',expected:'Debrecen',actual:'Debrecen',matches:true},
  {key:'type',label:'Ingatlantípus',expected:'Lakás',actual:'Lakás',matches:true}]};
 assert.equal(t.ui.matchingTags(card),'');
});

test('nearby location mismatches show only the other party location and escape both role-specific values',async()=>{
 const t=await setup();
 const location={key:'location',label:'Helyszín',expected:'Vénkert <keresett> & környéke',actual:'Másik városrész <ingatlan> & környéke',matches:false};
 for(const kind of ['property','search']){
  const html=t.ui.matchingTags({kind,isExact:false,matchDetails:[location,{key:'type',label:'Típus',expected:'PRIVATE-TYPE',actual:'PRIVATE-TYPE',matches:true}]});
  assert.match(html,kind==='search'?/Nem teljesülő feltételek/:/Az elképzeléseidtől eltérő paraméterek/);assert.match(html,/data-criterion="location"/);
  assert.doesNotMatch(html,/<keresett>|<ingatlan>|PRIVATE-TYPE/);
  if(kind==='property'){
   assert.match(html,/Másik városrész &lt;ingatlan&gt; &amp; környéke/);assert.doesNotMatch(html,/Vénkert/);
  }else{
   assert.match(html,/Vénkert &lt;keresett&gt; &amp; környéke/);assert.doesNotMatch(html,/Másik városrész/);
  }
 }
});

test('public cards display listing titles, discreet types and first names',async()=>{
 const t=await setup({hosted:true,hash:''}),html=t.document.getElementById('app').innerHTML;
 for(const text of ['Kertes otthont keresünk','Napfényes erkélyes otthon','Anna','Péter','landing-ad-title','landing-type','owner-first-name'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/Lakást keresnek|Eladó lakás|lakást keres/);assert.match(html,/<h3 class="landing-ad-title"><a class="landing-title-link" href="\/kereses\/[^" ]+">Kertes otthont keresünk<\/a><\/h3>/);
});

test('seller insights are property scoped, anonymous and show an active package without another purchase',async()=>{
 const m=createModel({getItem:()=>null,setItem:()=>{}}),own=m.getState(),property=own.properties[0],calls=[];
 const insights={propertyId:property.id,stats:{uniqueViewers:24,buyerLikes:7,sellerLikes:5,matchedViewers:3,matchRate:12.5},feedback:{total:2,items:[{id:'r1',reason:'layout',label:'Elrendezés',createdAt:'2026-11-10T10:00:00Z'}],reasonCounts:[{reason:'layout',label:'Elrendezés',count:2}],offset:0,limit:50,hasMore:false},activePackage:{id:'pack',size:10,receivedCount:2,remaining:8,enabled:true,createdAt:'2026-11-10T10:00:00Z',expiresAt:'2026-11-24T10:00:00Z',status:'active'},packages:[]};
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getPropertyInsights:async(id)=>{calls.push(id);return insights;}}});
 await t.click({action:'property-insights',id:property.id});const html=t.document.getElementById('app').innerHTML;
 assert.equal(calls.at(-1),property.id);for(const text of ['Statisztikák és visszajelzések','Látták','Kedvelték','Kedvelt keresések','12,5','2 db','2 / 10','8 még hiányzik','név nélkül'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/data-action="feedback-packages"/,'An active package cannot offer another purchase');
 assert.doesNotMatch(html,/data-action="feedback-toggle"|szüneteltet|folytathatod/,'An active paid package cannot be paused');
 await t.click({action:'feedback-toggle',id:property.id,enabled:'false'});assert.equal(insights.activePackage.enabled,true,'An obsolete pause action cannot alter the package');
 assert.doesNotMatch(t.document.getElementById('app').innerHTML,/buyerId|searchRequestId|PRIVATE-CONTACT/);
});

test('package purchase shows sizes and cost, and retains its UUID when a failed payment is retried',async()=>{
 const attempts=[],t=await setup({hosted:true,authenticated:true,apiOverrides:{buyFeedbackPackage:async(id,size,request)=>{attempts.push({id,size,request});throw new Error('Átmeneti hiba');}}});
 const property=t.model.getState().properties[0];t.ui.openFeedbackPackages(property.id);let html=t.document.getElementById('modal-root').innerHTML;
 for(const size of [10,20,50])assert.match(html,new RegExp('data-size="'+size+'"'));assert.match(html,/két hétig/);assert.match(html,/kreditet írunk jóvá/);assert.doesNotMatch(html,/válaszok árát|visszajelzések árát/);
 await t.click({action:'feedback-plan',id:property.id,size:'10'});html=t.document.getElementById('modal-root').innerHTML;assert.match(html,/Csomag indítása · 10 kredit/);
 const request=html.match(/data-request="([^"]+)"/)[1];assert.match(request,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
 await t.click({action:'feedback-buy',id:property.id,size:'10',request});await t.click({action:'feedback-buy',id:property.id,size:'10',request});
 assert.equal(attempts.length,2);assert.equal(attempts[0].request,request);assert.equal(attempts[1].request,request);assert.match(t.document.getElementById('modal-root').innerHTML,/Csomag indítása/);
});

test('pending feedback blocks the next card and sends a single button choice before closing',async()=>{
 const options=feedbackHelpers.FEEDBACK_OPTIONS,prompt={id:'invitation',propertyId:'p1',title:'Segíts Péternek egy visszajelzéssel',question:'Miért nem tetszett az ingatlan?',options},impressions=[],answers=[];let pending=prompt,finish;
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{pendingFeedback:async()=>({feedbackPrompt:pending}),recordImpression:async(...args)=>{impressions.push(args);},answerFeedback:async(id,reason)=>{answers.push({id,reason});await new Promise(resolve=>{finish=resolve;});pending=null;return{accepted:true,alreadyAnswered:false};}}});
 let html=t.document.getElementById('modal-root').innerHTML;assert.equal(t.document.getElementById('candidate'),null);assert.equal(impressions.length,0);
 assert.match(html,/Segíts Péternek egy visszajelzéssel/);assert.match(html,/Miért nem tetszett az ingatlan/);assert.equal((html.match(/data-action="feedback-answer"/g)||[]).length,8);assert.doesNotMatch(html,/modal-close|data-action="close"/);
 await t.click({action:'close'});assert.match(t.document.getElementById('modal-root').innerHTML,/feedback-survey/);
 const answering=t.click({action:'feedback-answer',reason:'layout'});await settle();assert.deepEqual(answers,[{id:'invitation',reason:'layout'}]);assert.match(t.document.getElementById('modal-root').innerHTML,/feedback-survey/,'The window stays until persistence succeeds');
 finish();await answering;await settle();assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.ok(t.document.getElementById('candidate'));assert.equal(impressions.length,1);
});

test('feedback decline and expired requests continue discovery without sending a paid response',async()=>{
 for(const expired of [false,true]){let pending={id:'survey',propertyId:'p1',title:'Segíts Annának egy visszajelzéssel',options:feedbackHelpers.FEEDBACK_OPTIONS},answer;
  const t=await setup({hosted:true,authenticated:true,apiOverrides:{pendingFeedback:async()=>pending,answerFeedback:async(id,reason)=>{answer={id,reason};pending=null;if(expired)throw Object.assign(new Error('Lejárt'),{status:410});return {accepted:false,alreadyAnswered:false};}}});
  await t.document.handlers.keydown({key:'Escape',preventDefault(){this.defaultPrevented=true;}});assert.deepEqual(answer,{id:'survey',reason:'decline'});assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.ok(t.document.getElementById('candidate'));
 }
});

test('discovery records only the visible card in both directions once and ignores stale visibility callbacks',async()=>{
 const observers=[],calls=[];class Observer{constructor(callback){this.callback=callback;observers.push(this);}observe(){}disconnect(){}}
 const t=await setup({hosted:true,authenticated:true,IntersectionObserver:Observer,apiOverrides:{recordImpression:async(...args)=>calls.push(args)}});
 assert.equal(calls.length,0);const first=observers.at(-1);first.callback([{isIntersecting:false,intersectionRatio:0}]);await settle();assert.equal(calls.length,0);
 first.callback([{isIntersecting:true,intersectionRatio:.5}]);await settle();assert.equal(calls.length,1);assert.equal(calls[0][1],t.model.getState().active.id);
 await t.ui.render();observers.at(-1).callback([{isIntersecting:true,intersectionRatio:.5}]);await settle();assert.equal(calls.length,1,'Repaints do not add another viewer');
 await t.click({page:'properties'});first.callback([{isIntersecting:true,intersectionRatio:1}]);await settle();assert.equal(calls.length,1,'A stale callback cannot count a hidden candidate');
 await t.click({action:'activate-one',kind:'property',id:'own-p1'});assert.equal(calls.length,1,'An unpainted seller-side search is not an impression');
 const seller=observers.at(-1),candidate=t.ui.getRecommendations()[0];assert.equal(candidate.kind,'search');seller.callback([{isIntersecting:true,intersectionRatio:.5}]);await settle();assert.equal(calls.length,2);assert.deepEqual(calls[1].slice(0,2),['own-p1',candidate.id],'An actual seller view records this search, not a property impression');
 await t.ui.render();observers.at(-1).callback([{isIntersecting:true,intersectionRatio:1}]);await settle();assert.equal(calls.length,2,'A search impression is deduplicated across repaints');await t.click({page:'settings'});seller.callback([{isIntersecting:true,intersectionRatio:1}]);await settle();assert.equal(calls.length,2,'A retired search observer cannot record another view');
});

test('incoming, matched and detailed listings count only actually visible foreign listings once',async context=>{
 for(const surface of ['incoming','matches','detail'])await context.test(surface,async()=>{
  const observers=[],calls=[];class Observer{constructor(callback){this.callback=callback;this.targets=[];observers.push(this);}observe(element){this.targets.push(element);}unobserve(){}disconnect(){}}
  const t=await setup({hosted:true,authenticated:true,IntersectionObserver:Observer,apiOverrides:{recordImpression:async(...args)=>calls.push(args)}});
  if(surface==='detail'){const item=t.ui.getRecommendations()[0];assert.ok(item.publicListingKey);t.ctx.location.hash='#listing/property/'+item.publicListingKey;await t.ui.render();await settle();}else await t.ui.changePage(surface);
  const visible=observers.findLast(observer=>observer.targets.some(element=>element.dataset.incomingDecisionId||element.dataset.seenMatchId||element.id==='public-listing'||element.classList.contains('public-listing-heading')));assert.ok(visible,surface);
  assert.equal(calls.length,0,'Fetching or painting a complete page is not an impression');
  const target=visible.targets[0];visible.callback([{target,isIntersecting:false,intersectionRatio:0}]);await settle();assert.equal(calls.length,0);
  visible.callback([{target,isIntersecting:true,intersectionRatio:.5}]);await settle();assert.equal(calls.length,1);assert.equal(calls[0][1],t.ui.getModelState().active.id);
  visible.callback([{target,isIntersecting:true,intersectionRatio:1}]);await settle();assert.equal(calls.length,1,'One person sees a listing only once in the statistics');
  await t.ui.changePage('settings');visible.callback([{target,isIntersecting:true,intersectionRatio:1}]);await settle();assert.equal(calls.length,1,'Retired listing observers cannot record a view');
 });
});

test('queued non-discovery impressions cannot cross route or raw session changes',async context=>{
 for(const fence of ['route','session'])await context.test(fence,async()=>{
  const observers=[],calls=[];class Observer{constructor(callback){this.callback=callback;this.targets=[];observers.push(this);}observe(element){this.targets.push(element);}disconnect(){}}
  const t=await setup({hosted:true,authenticated:true,hash:'#incoming',regionStorage:{'otthonra.api':'listing-view-session-a'},IntersectionObserver:Observer,apiOverrides:{recordImpression:async(...args)=>calls.push(args)}});
  const observer=observers.findLast(item=>item.targets.some(element=>element.dataset.incomingDecisionId)),target=observer?.targets.find(element=>element.dataset.incomingDecisionId);assert.ok(target);
  observer.callback([{target,isIntersecting:true,intersectionRatio:.5}]);
  if(fence==='route')t.ctx.location.hash='#settings';else t.regionStorage.set('otthonra.api','listing-view-session-b');
  await settle();assert.equal(calls.length,0,'A visibility callback must recheck its captured credentials and route before starting a write');
 });
});

test('discovery cards put the linked advertisement, owner, prices and readable facts in their role-specific places',async()=>{
 for(const seller of [false,true]){
  const t=await setup();if(seller)await t.click({action:'activate-one',kind:'property',id:'own-p1'});
  const html=t.document.getElementById('app').innerHTML,card=html.match(/<article\b[^>]*id="candidate"[^>]*>([\s\S]*?)<\/article>/)?.[1];assert.ok(card);
  const bodyAt=card.indexOf('class="property-body"'),ownerAt=card.indexOf('class="discovery-owner"'),featuresAt=card.indexOf('class="property-features"'),descriptionAt=card.indexOf('class="seller-description"');
  assert.ok(bodyAt>0&&ownerAt>=0&&ownerAt<bodyAt,'The advertiser belongs to the visual hero rather than the details body');
  assert.equal((card.match(/class="owner-first-name(?: [^"]*)?"/g)||[]).length,1,'The advertiser is shown once');
  assert.match(card,/<button[^>]*class="[^"]*\bdiscovery-match-score\b[^"]*"[^>]*data-action="connection-score"[^>]*data-kind="(?:property|search)"[^>]*>[\s\S]*?class="match-score-value"[^>]*>[^<]+%<\/span><small class="match-score-label">egyezés/,'The whole compatibility badge is an accessible criteria button with separate value and caption');
  assert.ok(featuresAt>bodyAt&&descriptionAt>featuresAt,'The basic facts precede the advertisement text');
  if(seller){
   assert.match(html,/id="candidate"[^>]*class="[^"]*discovery-search-card|class="[^"]*discovery-search-card[^>]*id="candidate"/);
   const titleAt=card.indexOf('<h2>'),budgetAt=card.indexOf('class="price"');assert.ok(titleAt>=0&&titleAt<bodyAt&&budgetAt>titleAt&&budgetAt<bodyAt,'The search title and its budget occupy the hero, budget below the title');
   assert.match(card,/<h2><a class="listing-title-link"/);assert.doesNotMatch(card,/class="avatar"|seller-status/,'Search hero has no unexplained initial or redundant status');
   assert.match(card,/<div class="discovery-hero-focus"><button[^>]*class="[^"]*specialization[^"]*"[^>]*data-action="focus-info"[^>]*><span class="focus-score-value">[\d,]+%<\/span><small class="focus-score-label">fókuszált keresés<\/small><\/button>/,'Focus is a separate hero target with a percentage above its caption and no information icon');
  }else{
   assert.match(html,/id="candidate"[^>]*class="[^"]*discovery-property-card|class="[^"]*discovery-property-card[^>]*id="candidate"/);
   assert.doesNotMatch(card,/save-note|data-action="focus-info"/,'The owner replaces the old image information button, and properties have no search-focus badge');
   const titleAt=card.indexOf('discovery-title-row'),locationAt=card.indexOf('listing-location-link');assert.ok(titleAt>bodyAt&&locationAt>titleAt,'The linked title and price precede the location');
   assert.match(card,/<div class="[^"]*discovery-title-row[^"]*">[\s\S]*?<h2><a class="listing-title-link"[\s\S]*?class="price"/);
  }
 }
});

test('discovery hero titles and moved descriptions stay escaped in both recommendation perspectives',async()=>{
 for(const kind of ['property','search']){
  const local=createModel({getItem:()=>null,setItem(){}});if(kind==='search')local.activate('property','own-p1');const snapshot=local.getState(),item={...local.feed()[0],title:'Fényes <otthon> & saját tér',description:'Nyugalom <b>és</b> jó közlekedés.'};assert.equal(item.kind,kind);
  const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:()=>snapshot,recommendations:()=>({active:snapshot.active,items:[item],stage:'exact'})}}),html=t.document.getElementById('app').innerHTML;
  assert.match(html,/Fényes &lt;otthon&gt; &amp; saját tér/);assert.match(html,/Nyugalom &lt;b&gt;és&lt;\/b&gt; jó közlekedés\./);assert.doesNotMatch(html,/<otthon>|Nyugalom <b>/);
 }
});

test('discovery match percentages open the shared role-aware criteria without reading or changing the pair',async()=>{
 for(const kind of ['property','search']){
  const t=await setup();if(kind==='search')await t.click({action:'activate-one',kind:'property',id:'own-p1'});const before=t.model.getState(),app=t.document.getElementById('app').innerHTML,item=t.model.feed()[0];let reads=0;
  t.model.getListingContext=()=>{reads++;throw new Error('The rendered candidate already contains its comparison');};
  await t.click({action:'connection-score',kind,id:item.id});const html=t.document.getElementById('modal-root').innerHTML;
  assert.ok(html.includes(kind==='property'?`${item.score}% egyezés a keresési feltételeiddel`:item.score===100?'Az ingatlanod 100%-ban megfelel ennek a keresésnek.':`Az ingatlanod ${item.score}%-ban felel meg ennek a keresésnek`));assert.match(html,/match-comparison/);assert.doesNotMatch(html,/connection-score-title-link|connection-score-summary|Mit jelent az egyezési százalék/);assert.equal(reads,0);
  assert.equal(t.document.getElementById('app').innerHTML,app);assert.deepEqual(t.model.getState(),before,'Reading criteria cannot decide, activate or charge');
 }
});

test('the complete focused-search badge opens the updated explanation and highlights its final sentence',async()=>{
 const t=await setup();await t.click({action:'activate-one',kind:'property',id:'own-p1'});
 let html=t.document.getElementById('app').innerHTML;assert.match(html,/<button[^>]*class="[^"]*specialization[^"]*"[^>]*data-action="focus-info"[^>]*><span class="focus-score-value">[\d,]+%<\/span><small class="focus-score-label">fókuszált keresés<\/small><\/button>/);assert.doesNotMatch(html,/Specializáltság:/);
 const before=t.model.getState();await t.click({action:'focus-info'});html=t.document.getElementById('modal-root').innerHTML;
 assert.match(html,/Mit jelent a fókuszált keresés\?/);assert.ok(html.includes('A százalék azt mutatja, mennyire szűkítette a kereső a megadott igényeit. A pontosabb helyszín, a szűkebb ár-, méret- és szobatartomány, valamint a több kiválasztott feltétel magasabb értéket eredményez.'));
 assert.ok(html.includes('<strong>Minél magasabb értéket kapsz, annál nagyobb lehet az előnyöd más ingatlanokkal szemben, amennyiben a tied megfelel a keresési kritériumok zömének.</strong>'));assert.doesNotMatch(html,/kártya tetején látható egyezési százalék/);assert.deepEqual(t.model.getState(),before);
});

test('the report dialog contains ordered radios only and a duplicate report persists as its own reason',async()=>{
 const t=await setup();await t.click({action:'report-account',kind:'property',id:'p1'});const html=t.document.getElementById('modal-root').innerHTML;
 assert.match(html,/aria-labelledby="report-question"/);assert.equal((html.match(/type="radio"/g)||[]).length,accountHelpers.REPORT_REASON_OPTIONS.length);assert.doesNotMatch(html,/<select|Jelentés oka|A következő fejezeted|profilnál|Korábban jelzett/);
 const values=[...html.matchAll(/type="radio" name="reportReason" value="([^"]+)"/g)].map(match=>match[1]);assert.deepEqual(values,accountHelpers.REPORT_REASON_OPTIONS.map(option=>option.value));
 chooseReport(t,'duplicate_listing');await t.click({action:'confirm-report',kind:'property',id:'p1'});assert.equal(t.model.getState().reportedEntities[0].reason,'duplicate_listing');
});

test('seller insights omit measurement and frequency boilerplate and express refunds only as credits',async()=>{
 const t=await setup();await t.click({action:'property-insights',id:'own-p1'});let html=t.document.getElementById('app').innerHTML;
 assert.doesNotMatch(html,/A megjelenések mérése|1 visszajelzés = 1 kredit|A keresők csak ritkán kapnak/);
 await t.click({action:'feedback-packages',id:'own-p1'});html=t.document.getElementById('modal-root').innerHTML;assert.match(html,/kreditet írunk jóvá/);assert.doesNotMatch(html,/hiányzó.*árát/);
 await t.click({action:'feedback-plan',id:'own-p1',size:'10'});html=t.document.getElementById('modal-root').innerHTML;assert.match(html,/kreditet írunk jóvá/);assert.doesNotMatch(html,/hiányzó.*árát/);
});

test('feedback trial controls require explicit hosted-test capability and reset through the model',async()=>{
 const scenario={available:true,role:'buyer',propertyId:'own-p1',searchId:'own-s1',buyerEmail:'visszajelzes-kereso@otthonra.local',sellerEmail:'visszajelzes-elado@otthonra.local'};let resets=0,release;
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getFeedbackScenario:()=>scenario,resetFeedbackScenario:()=>{resets++;return new Promise(resolve=>{release=resolve;});}}});
 assert.match(t.document.getElementById('app').innerHTML,/Visszajelzés-próba|visszajelzes-kereso@otthonra.local/);
 assert.ok(t.document.getElementById('candidate'));const pending=t.click({action:'feedback-scenario-reset'});await settle();assert.equal(resets,1);assert.equal(t.document.getElementById('candidate'),null);assert.match(t.document.getElementById('app').innerHTML,/feedback-scenario-resetting/);release();await pending;assert.equal(t.ctx.location.hash,'#discover');assert.ok(t.document.getElementById('candidate'));
 const selected=[],sellerModel=createModel({getItem:()=>null,setItem(){}});const seller=await setup({hosted:true,authenticated:true,apiOverrides:{getState:()=>sellerModel.getState(),getFeedbackScenario:()=>({...scenario,role:'seller'}),resetFeedbackScenario:()=>sellerModel.activate('property',scenario.propertyId),getPropertyInsights:id=>{selected.push(id);return {stats:{},feedback:{items:[],reasonCounts:[]}};}}});await seller.click({action:'feedback-scenario-reset'});assert.equal(seller.ctx.location.hash,'#insights');assert.equal(selected.at(-1),scenario.propertyId);
 const ordinary=await setup({hosted:true,authenticated:true,apiOverrides:{getFeedbackScenario:()=>({available:false})}});assert.doesNotMatch(ordinary.document.getElementById('app').innerHTML,/feedback-scenario-reset/);
 const production=await setup({hosted:true,authenticated:true,environment:'production',apiOverrides:{getFeedbackScenario:()=>{throw new Error('No test endpoint in production');}}});assert.doesNotMatch(production.document.getElementById('app').innerHTML,/feedback-scenario-reset|Nem érhető el a munkatér/);
});

function editorChoice(t,name,value){
 const ids=[...t.document.html.matchAll(new RegExp('<input\\b[^>]*\\sid="([^\"]+)"[^>]*\\bname="'+name+'"[^>]*>','g'))].map(match=>match[1]);
 const choice=ids.map(id=>t.document.getElementById(id)).find(input=>input.value===String(value));assert.ok(choice,`Missing ${name} choice ${value}`);return choice;
}
async function advanceEditor(t,target){
 for(let attempt=0;editorStep(t)<target&&attempt<6;attempt++){
  const before=editorStep(t);await editorAction(t,'editor-next');assert.equal(editorStep(t),before+1,'A valid step must advance exactly once: '+(t.document.getElementById('property-address-status')?.textContent||''));
 }
 assert.equal(editorStep(t),target);
}

test('search editor exposes named stages, validates the current topic and retains all mounted values when revisiting',async()=>{
 const t=await setup(),saved=[],save=t.model.saveEntity;t.model.saveEntity=(...args)=>{saved.push(args);return save(...args);};
 t.ui.openEditor('search');const form=t.document.getElementById('entity-form'),html=t.document.getElementById('app').innerHTML;
 for(const label of ['Helyszín','Ingatlan típusa','Ár és méret','Ingatlanjellemzők','Kényelem és felszereltség','További elképzelések'])assert.ok(html.includes(label),label);
 assert.equal(editorStep(t),0);assert.equal(t.document.getElementById('editor-back').hidden,true);
 await editorAction(t,'editor-next');assert.equal(editorStep(t),0);assert.equal(t.document.activeElement.id,'location-input');
 assert.ok(t.document.getElementById('location-input').reportedValidity>0,'The location input uses one native browser bubble');assert.equal(t.document.getElementById('location-input').validationMessage,'Adj meg legalább egy helyszínt.');assert.equal(t.document.getElementById('location-error').hidden,true);assert.equal(saved.length,0);
 await chooseLocation(t,'city:Debrecen');await chooseLocation(t,'city:Hajdúszoboszló');
 await editorAction(t,'editor-next');assert.equal(editorStep(t),1);
 assert.equal(t.document.getElementById('editor-step-button-1').getAttribute('aria-current'),'step');
 assert.equal(t.document.getElementById('editor-step-button-0').getAttribute('data-editor-state'),'completed');
 chooseEditorType(t,'Lakás');assert.equal(editorStep(t),2);
 t.document.getElementById('f-maxPrice').value='125';t.document.getElementById('f-minArea').value='65';t.document.getElementById('f-minRooms').value='3';
 for(const name of ['minPrice','maxArea','maxRooms'])t.document.getElementById('f-'+name).value='';
 await editorAction(t,'editor-next');assert.equal(editorStep(t),3);
 editorChoice(t,'conditions','Jó').checked=true;editorChoice(t,'conditions','Új/felújított').checked=true;editorChoice(t,'buildings','Tégla').checked=true;
 await editorAction(t,'editor-next');assert.equal(editorStep(t),4);
 editorChoice(t,'heatingTypes','Hőszivattyú').checked=true;editorChoice(t,'floors','0').checked=true;t.document.getElementById('f-ceilingHeight').value='3 m feletti';
 await editorAction(t,'editor-next');assert.equal(editorStep(t),5);const title=t.document.getElementById('f-title');assert.match(title.value,/Debrecen/);assert.match(title.value,/125/);title.value='Megőrzött keresési elképzelés';title.handlers.input({target:title});t.document.getElementById('f-description').value='Fényes, csendes otthont szeretnénk.';
 await editorAction(t,'editor-back');assert.equal(editorStep(t),4);assert.equal(editorChoice(t,'heatingTypes','Hőszivattyú').checked,true);
 await editorAction(t,'editor-step-button-0');assert.equal(editorStep(t),0);
 assert.match(t.document.getElementById('location-chips').innerHTML,/Debrecen/);assert.match(t.document.getElementById('location-chips').innerHTML,/Hajdúszoboszló/);
 assert.equal(t.document.getElementById('f-title').value,'Megőrzött keresési elképzelés');assert.equal(t.document.getElementById('f-maxPrice').value,'125');
 assert.equal(editorChoice(t,'conditions','Új/felújított').checked,true);assert.equal(t.document.getElementById('f-description').value,'Fényes, csendes otthont szeretnénk.');
 assert.equal(t.document.getElementById('entity-form'),form,'Step navigation must preserve the mounted form');assert.equal(saved.length,0,'Navigation never saves a draft entity');
 await editorAction(t,'editor-step-button-5');assert.equal(editorStep(t),5);submitEditor(t);await settle();
 assert.equal(saved.length,1);const result=t.model.getState().searches.find(item=>item.title==='Megőrzött keresési elképzelés');assert.ok(result);
 assert.deepEqual([...result.locationIds],['city:Debrecen','city:Hajdúszoboszló']);assert.equal(result.maxPrice,125);assert.equal(result.minArea,65);assert.equal(result.minRooms,3);
 for(const name of ['minPrice','maxArea','maxRooms'])assert.equal(result[name],null);
 assert.deepEqual([...result.conditions],['Jó','Új/felújított']);assert.deepEqual([...result.heatingTypes],['Hőszivattyú']);assert.deepEqual([...result.floors],[0]);assert.equal(result.description,'Fényes, csendes otthont szeretnénk.');
 assert.match(t.document.getElementById('modal-root').innerHTML,/Ingatlanok felfedezése/);
});

test('seller wizard preserves required house plot, nullable amenities, image URLs and multiple parking choices through backtracking',async()=>{
 const t=await setup(),before=t.model.getState(),saved=[],attached=[],writes=[],save=t.model.saveEntity,attach=t.model.attachPropertyPhotos;t.model.saveEntity=(...args)=>{writes.push('create');saved.push(args);return save(...args);};t.model.attachPropertyPhotos=(...args)=>{writes.push('attach');attached.push(args);return attach(...args);};
 t.ui.openEditor('property');const html=t.document.getElementById('app').innerHTML;
 await chooseEditorType(t,'Ház');
 for(const label of ['Helyszín','Ingatlan típusa','Ár és méret','Ingatlanjellemzők','Felszereltség','Képek és leírás'])assert.ok(html.includes(label),label);
 await chooseLocation(t,'city:Solymár');t.document.getElementById('f-street').value=testStreetName(t);t.document.getElementById('f-houseNumber').value='12/A';
 await editorAction(t,'editor-next');assert.equal(editorStep(t),2);
 for(const [name,value] of Object.entries({price:'110.5',area:'130.5',wholeRooms:'3',halfRooms:'1'}))t.document.getElementById('f-'+name).value=value;
 await editorAction(t,'editor-next');assert.equal(editorStep(t),2,'A house cannot advance without its plot');assert.equal(t.document.activeElement.id,'f-lotArea');
 t.document.getElementById('f-lotArea').value='720';await editorAction(t,'editor-next');assert.equal(editorStep(t),3);
 t.document.getElementById('f-condition').value='Jó';t.document.getElementById('f-building').value='Tégla';
 await editorAction(t,'editor-next');assert.equal(editorStep(t),4);
 for(const [name,value] of Object.entries({heatingType:'Hőszivattyú',insulated:'false',airConditioning:'true',solarPanels:''}))chooseOptionalCard(t,name,value);chooseEnergy(t,'energyRating','A+');
 editorChoice(t,'parkingTypes','Garázs').checked=true;editorChoice(t,'parkingTypes','Udvari beálló').checked=true;
 await editorAction(t,'editor-next');assert.equal(editorStep(t),5);
 const title=t.document.getElementById('f-title');assert.match(title.value,/^Eladó ház – Solymár/);title.value='Lépésenként megőrzött családi ház';title.handlers.input({target:title});
 t.document.getElementById('property-images').value='https://example.test/elol.jpg\nhttps://example.test/kert.jpg';t.document.getElementById('f-description').value='Az eddig bevitt részletek maradjanak meg.';
 await editorAction(t,'editor-step-button-2');assert.equal(editorStep(t),2);assert.equal(t.document.getElementById('f-lotArea').value,'720');
 await editorAction(t,'editor-step-button-4');assert.equal(t.document.getElementById('f-insulated').value,'false');assert.equal(t.document.getElementById('f-solarPanels').value,'');assert.equal(editorChoice(t,'parkingTypes','Garázs').checked,true);
 await editorAction(t,'editor-step-button-5');assert.match(t.document.getElementById('property-images').value,/kert\.jpg/);assert.equal(saved.length,0);
 submitEditor(t);await settle();assert.equal(saved.length,1);assert.equal(attached.length,1);assert.deepEqual(writes,['create','attach']);assert.equal(saved[0][2],undefined);assert.deepEqual(saved[0][1].images,[],'Property creation precedes attaching the selected images');
 const result=t.model.getState().properties.find(item=>item.title==='Lépésenként megőrzött családi ház');assert.ok(result);assert.equal(attached[0][0],result.id,'Photo-only attachment targets the created property');assert.deepEqual(Object.keys(attached[0][1]),['images']);assert.equal(t.model.getState().properties.filter(item=>item.title===result.title).length,1);assert.equal(result.lotArea,720);assert.equal(result.insulated,false);assert.equal(result.airConditioning,true);assert.equal(result.solarPanels,null);assert.equal(result.wholeRooms,3);assert.equal(result.halfRooms,1);
 assert.deepEqual([...result.parkingTypes],['Udvari beálló','Garázs']);assert.deepEqual([...result.images],['https://example.test/elol.jpg','https://example.test/kert.jpg']);assert.equal(result.floor,null);assert.equal(result.balcony,null);assert.equal(result.elevator,false);
 assert.deepEqual(t.model.getState().active,before.active);
});

test('final wizard submission revisits an invalid earlier topic instead of silently saving hidden invalid controls',async()=>{
 const t=await setup(),calls=[],save=t.model.saveEntity;t.model.saveEntity=(...args)=>{calls.push(args);return save(...args);};
 t.ui.openEditor('search','own-s1');await advanceEditor(t,5);
 t.document.getElementById('f-maxPrice').value='';submitEditor(t);await settle();
 assert.equal(editorStep(t),2);assert.equal(t.document.activeElement.id,'f-maxPrice');assert.equal(calls.length,0);assert.equal(t.document.getElementById('f-maxPrice').hidden,false);
 t.document.getElementById('f-maxPrice').value='95';await advanceEditor(t,5);submitEditor(t);await settle();assert.equal(calls.length,1);assert.equal(t.model.getState().searches.find(item=>item.id==='own-s1').maxPrice,95);
 assert.equal(t.document.getElementById('modal-root').innerHTML,'','An edit does not open the new-search activation offer');
});

test('wizard range errors stay in the price and size topic and future-step clicks cannot bypass validation',async()=>{
 const t=await setup();t.ui.openEditor('search');
 await editorAction(t,'editor-step-button-5');assert.equal(editorStep(t),0,'A future topic cannot bypass missing required earlier details');assert.equal(t.document.activeElement.id,'location-input');
 await chooseLocation(t,'city:Debrecen');await editorAction(t,'editor-next');chooseEditorType(t,'Lakás');assert.equal(editorStep(t),2);
 t.document.getElementById('f-minPrice').value='100';t.document.getElementById('f-maxPrice').value='80';await editorAction(t,'editor-next');assert.equal(editorStep(t),2);const maximum=t.document.getElementById('f-maxPrice');assert.equal(t.document.activeElement,maximum);assert.match(maximum.validationMessage,/nem lehet kisebb/);assert.ok(maximum.reportedValidity>0);assert.equal(maximum.lastInvalidEvent.defaultPrevented,false);assert.equal(t.document.getElementById('f-maxPrice-validation-error'),null,'An invalid bound has its native bubble without an inline copy');
 t.document.getElementById('f-minPrice').value='';t.document.getElementById('f-minArea').value='40';await editorAction(t,'editor-next');assert.equal(editorStep(t),3);
 await editorAction(t,'editor-back');assert.equal(editorStep(t),2);assert.equal(t.document.getElementById('f-maxPrice').value,'80');
});

test('wizard editing and cancellation preserve the saved entity and clean up location listeners',async()=>{
 const t=await setup(),before=t.model.getState(),pointers=t.document.listenerCount('pointerdown'),focus=t.document.listenerCount('focusin');
 t.ui.openEditor('search','own-s1');const originalTitle=t.document.getElementById('f-title').value;assert.equal(originalTitle,before.searches.find(item=>item.id==='own-s1').title);
 t.document.getElementById('f-title').value='Ez még csak piszkozat';await advanceEditor(t,3);await editorAction(t,'editor-step-button-0');assert.equal(t.document.getElementById('f-title').value,'Ez még csak piszkozat');
 await t.click({action:'editor-cancel'});assert.equal(t.document.getElementById('entity-form'),null);assert.deepEqual(t.model.getState(),before);
 assert.equal(t.document.listenerCount('pointerdown'),pointers);assert.equal(t.document.listenerCount('focusin'),focus);
});

test('discovery dock follows exact and automatic partial candidates and disappears for empty feeds and pending feedback',async()=>{
 const t=await setup();let html=t.document.getElementById('app').innerHTML;assert.match(html,/discovery-decision-dock/);assert.match(html,/class="card-actions"/);
 await t.click({action:'activate-one',kind:'property',id:'own-p1'});html=t.document.getElementById('app').innerHTML;assert.match(html,/discovery-decision-dock/);assertDockCost(html,2);
 await t.click({page:'properties'});assert.doesNotMatch(t.document.getElementById('app').innerHTML,/discovery-decision-dock/);
 const empty=await setup({hosted:true,authenticated:true,apiOverrides:{recommendations:()=>({items:[],stage:'empty'})}});assert.doesNotMatch(empty.document.getElementById('app').innerHTML,/discovery-decision-dock/);
 const partialSeed={...createModel({getItem:()=>null,setItem:()=>{}}).feed()[0],score:75,isExact:false};const partial=await setup({hosted:true,authenticated:true,apiOverrides:{recommendations:()=>({items:[partialSeed],stage:'approximate'})}});assert.match(partial.document.getElementById('app').innerHTML,/discovery-decision-dock/);assert.doesNotMatch(partial.document.getElementById('app').innerHTML,/approximate-accept/);
 const pending=await setup({hosted:true,authenticated:true,apiOverrides:{pendingFeedback:()=>({feedbackPrompt:{id:'pending',title:'Segíts egy visszajelzéssel',options:feedbackHelpers.FEEDBACK_OPTIONS}})}});assert.doesNotMatch(pending.document.getElementById('app').innerHTML,/discovery-decision-dock/);
});

test('wizard final-save retries cannot duplicate a pending write or navigate away from the submitted topic',async()=>{
 const t=await setup(),save=t.model.saveEntity,calls=[];let release;
 t.ui.openEditor('search','own-s1');await advanceEditor(t,5);
 t.document.getElementById('f-description').value='Egyetlen mentésből létrejövő módosítás.';
 t.model.saveEntity=async(...args)=>{calls.push(args);await new Promise(resolve=>{release=resolve;});return save(...args);};
 submitEditor(t);await settle();assert.equal(calls.length,1);
 submitEditor(t);await editorAction(t,'editor-back');assert.equal(editorStep(t),5);assert.equal(calls.length,1);
 release();await settle();assert.equal(calls.length,1);assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 assert.equal(t.model.getState().searches.find(item=>item.id==='own-s1').description,'Egyetlen mentésből létrejövő módosítás.');
});

test('editing a saved holiday-home property or search preserves its existing type throughout the wizard and final save',async()=>{
 let raw;const seed=createModel({getItem:()=>null,setItem:(_key,value)=>{raw=JSON.parse(value);}});seed.activate('search','own-s1');
 raw.properties.find(item=>item.id==='own-p1').type='Nyaraló';raw.searches.find(item=>item.id==='own-s1').type='Nyaraló';
 for(const kind of ['property','search']){
  const t=await setup({initialRaw:raw}),id=kind==='property'?'own-p1':'own-s1';
  t.ui.openEditor(kind,id);const type=t.document.getElementById('f-type');assert.equal(type.value,'Nyaraló','A saved type outside the creation choices must remain selected');
  await advanceEditor(t,5);await editorAction(t,'editor-step-button-0');assert.equal(t.document.getElementById('f-type'),type);assert.equal(type.value,'Nyaraló');
  await editorAction(t,'editor-step-button-5');submitEditor(t);await settle();
  const collection=kind==='property'?t.model.getState().properties:t.model.getState().searches;
  assert.equal(collection.find(item=>item.id===id).type,'Nyaraló','Saving unrelated edits must not silently convert a holiday home into a flat');
  assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 }
});


test('editor validation and dialog opening focus choose visible enabled fields and ignore replaced dialogs',async()=>{
 const t=await setup({captureTimers:true});t.ui.openEditor('search');
 assert.equal(t.document.getElementById('entity-form').querySelector('input,select,button,textarea').id,'editor-step-button-0','The left progress menu precedes the form fields in DOM order');assert.equal(t.document.currentModal,null);
 const before=t.document.focusEvents.length;await editorAction(t,'editor-next');assert.equal(t.document.activeElement.id,'location-input');assert.deepEqual(t.document.focusEvents.slice(before),['location-input'],'Page validation focuses the first invalid field without moving through the progress controls');
 t.ui.openModal('<div id="hidden-fields" hidden><input id="hidden-field"></div><input id="disabled-field" disabled><textarea id="visible-field"></textarea><button id="visible-action">Folytatás</button>');
 t.runTimers();assert.equal(t.document.activeElement.id,'visible-field','Hidden ancestors and disabled controls cannot receive opening focus');
 t.ui.openModal('<button id="disabled-action" disabled>Nem</button><button id="hidden-action" hidden>Nem</button><button id="fallback-action">Rendben</button>');
 t.runTimers();assert.equal(t.document.activeElement.id,'fallback-action','An action-only dialog focuses its first enabled visible action');
 t.ui.openModal('<input id="replaced-field">');const replaced=t.document.querySelector('.modal');t.ui.openModal('<input id="replacement-field">');assert.notEqual(t.document.querySelector('.modal'),replaced);
 const replacementStart=t.document.focusEvents.length;t.runNextTimer();assert.equal(t.document.focusEvents.length,replacementStart,'The replaced dialog timer must not move focus into the new dialog');
 t.runNextTimer();assert.equal(t.document.activeElement.id,'replacement-field');assert.deepEqual(t.document.focusEvents.slice(replacementStart),['replacement-field']);
 t.ui.openModal('<input id="closed-field">');t.ui.closeModal();const closedStart=t.document.focusEvents.length;t.runTimers();assert.equal(t.document.focusEvents.length,closedStart,'A closed dialog timer cannot steal focus');
});

test('deferred modal opening focus preserves an editor control the user already focused',async()=>{
 const t=await setup({captureTimers:true});t.ui.openEditor('property','own-p1');
 const street=t.document.getElementById('f-street'),list=t.document.getElementById('street-options');
 street.focus();street.value='Pozsonyi';street.handlers.input();assert.equal(list.hidden,false);
 const before=t.document.focusEvents.length;t.runNextTimer();
 assert.equal(t.document.activeElement.id,street.id,'The opening focus timer must not interrupt typing in the street field');
 assert.equal(t.document.focusEvents.length,before,'A focused editor control must not be focused elsewhere again');
 assert.equal(street.value,'Pozsonyi');assert.equal(list.hidden,false);
});

function configuredCriteriaRaw(kind){
 let raw;const model=createModel({getItem:()=>null,setItem:(_key,value)=>{raw=JSON.parse(value);}});model.activate(kind,kind==='property'?'own-p1':'own-s1');
 Object.assign(raw.properties.find(item=>item.id==='own-p1'),{
  title:'Minden adat <otthon> & fény',type:'Lakás',locationId:'district:Budapest:5',city:'Budapest',district:'V.',neighborhood:'Belváros',address:'Budapest, Nádor utca 12.',addressDetails:{street:'Nádor utca',houseNumber:'12.',postalCode:'1051'},
  price:92.5,area:66.5,wholeRooms:2,halfRooms:1,rooms:2.5,floor:0,condition:'Átlagos',building:'Tégla',constructionYear:new Date().getUTCFullYear()-35,constructionYearExact:false,view:'Udvari',ceilingHeight:'3 m feletti',
  heatingType:'Nincs fűtés',secondaryHeatingType:'Klíma',insulated:false,energyRating:'BB',airConditioning:false,solarPanels:true,parkingTypes:['Udvari beálló','Garázs'],
  balcony:false,elevator:true,images:['https://example.test/elol.jpg','https://example.test/udvar.jpg'],description:'Tágas <belső> & csendes udvar.'
 });
 Object.assign(raw.searches.find(item=>item.id==='own-s1'),{
  title:'Minden feltétel <keresés> & tér',type:'Lakás',locationIds:['city:Debrecen','district:Budapest:5'],city:'Debrecen',districts:['V.'],
  minPrice:0,maxPrice:120.5,minArea:0,maxArea:150,minRooms:1,maxRooms:6,conditions:['Átlagos','Jó'],buildings:['Tégla','Panel'],
  constructionAges:['10 évnél fiatalabb','31–40 év közötti'],views:['Kertre néző','Panorámás'],heatingTypes:['Hőszivattyú','Klíma'],ceilingHeight:'3 m alatti',floors:[-1,0,11],
  balcony:true,elevator:true,moveIn:'Azonnal',financing:'Saját forrásból',description:'Csendes <kert> & tágas tér.'
 });
 return raw;
}
test('full-width discovery keeps configured search criteria in the read-only popup',async()=>{
 const raw=configuredCriteriaRaw('search');Object.assign(raw.searches.find(item=>item.id==='own-s1'),{publicMaxPrice:90,excludeTopFloor:true,excludeGroundFloorAndBelow:true,atticPreference:'exclude',minEnergyRating:'B',airConditioning:true,privateGarden:true});
 const t=await setup({initialRaw:raw}),before=t.model.getState(),html=t.document.getElementById('app').innerHTML;
 assert.match(html,/discovery-full-width/);assert.doesNotMatch(html,/<aside class="aside"|class="page-heading"|Egy új történet kezdete|data-action="new"/);
 await t.click({action:'active-criteria-summary'});
 const expected={type:'Ingatlan típusa',locationIds:'Helyszínek',minPrice:'Minimum ár',maxPrice:'Maximum ár (privát)',publicMaxPrice:'Publikus maximum ár',minArea:'Minimum alapterület',maxArea:'Maximum alapterület',minRooms:'Minimum szobaszám',maxRooms:'Maximum szobaszám',conditions:'Állapot',buildings:'Falazat',constructionAges:'Építés éve',views:'Kilátás',heatingTypes:'Fűtés típusa',ceilingHeight:'Belmagasság',floors:'Emelet',excludeTopFloor:'Legfelső emelet',excludeGroundFloorAndBelow:'Földszint és szuterén',atticPreference:'Tetőtér',minEnergyRating:'Minimum energetikai besorolás',airConditioning:'Légkondi',privateGarden:'Saját kert',balcony:'Erkély',elevator:'Lift',moveIn:'Költözés',financing:'Finanszírozás'};
 for(const [key,label]of Object.entries(expected))assert.equal(criteriaRow(t,key).label,label);
 assert.match(criteriaRow(t,'maxPrice').text,/120,5/);assert.match(criteriaRow(t,'publicMaxPrice').text,/90/);
 assert.match(criteriaRow(t,'buildings').text,/Tégla, Panel/);assert.match(criteriaRow(t,'floors').text,/Szuterén, Földszint, 8 vagy afölötti/);
 assert.equal(criteriaRow(t,'balcony').text,'Szükséges');assert.equal(criteriaRow(t,'elevator').text,'Szükséges');assert.equal(criteriaRow(t,'moveIn').text,'Azonnal');assert.equal(criteriaRow(t,'financing').text,'Saját forrásból');
 assert.deepEqual(t.model.getState(),before,'Inspecting active criteria never changes the profile or credits');
});
test('seller summary retains plot and amenity facts without showing house-only apartment fields',async()=>{
 for(const house of [false,true]){
  const raw=configuredCriteriaRaw('property'),property=raw.properties.find(item=>item.id==='own-p1');Object.assign(property,{privateGarden:true,buildingFloors:4,isAttic:false,...house?{type:'Ház',lotArea:650}:{}});
  const t=await setup({initialRaw:raw}),before=t.model.getState();assert.doesNotMatch(t.document.getElementById('app').innerHTML,/<aside class="aside"/);await t.click({action:'active-criteria-summary'});
  assert.equal(criteriaRow(t,'insulated').text,'Nincs');assert.equal(criteriaRow(t,'solarPanels').text,'Van');assert.match(criteriaRow(t,'parkingTypes').text,/Udvari beálló, Garázs/);assert.ok(criteriaRow(t,'heatingType').text);assert.ok(criteriaRow(t,'energyRating').text);
  const popup=t.document.getElementById('modal-root').innerHTML;
  if(house){assert.match(criteriaRow(t,'lotArea').text,/650/);for(const field of ['floor','buildingFloors','isAttic','balcony','elevator','privateGarden'])assert.equal(popup.includes('data-summary-field="'+field+'"'),false);}
  else{assert.equal(criteriaRow(t,'floor').text,'Földszint');assert.equal(criteriaRow(t,'buildingFloors').text,'4');assert.equal(criteriaRow(t,'isAttic').text,'Nincs');assert.equal(criteriaRow(t,'balcony').text,'Nincs');assert.equal(criteriaRow(t,'elevator').text,'Van');assert.equal(criteriaRow(t,'privateGarden').text,'Van');}
  assert.deepEqual(t.model.getState(),before);
 }
});

function criteriaRow(t,key){
 const html=t.document.getElementById('modal-root').innerHTML,match=html.match(new RegExp('<div\\b(?=[^>]*\\bdata-summary-field="'+key+'")[^>]*>\\s*<dt\\b[^>]*>([\\s\\S]*?)<\\/dt>\\s*<dd\\b[^>]*>([\\s\\S]*?)<\\/dd>'));
 assert.ok(match,`The criteria summary must include the configured ${key} parameter`);
 return {label:match[1].replace(/<[^>]*>/g,''),html:match[2],text:match[2].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()};
}

test('location and street queries use search inputs while editor progress retains accessible state without visible status captions',async()=>{
 for(const kind of ['search','property']){
  const t=await setup();t.ui.openEditor(kind,kind==='property'?'own-p1':'own-s1');const form=t.document.getElementById('entity-form'),location=t.document.getElementById('location-input');
  assert.equal(location.type,'search');assert.equal(location.getAttribute('role'),'combobox');assert.equal(location.getAttribute('autocomplete'),'off');assert.equal(location.getAttribute('aria-autocomplete'),'list');
  assert.deepEqual(form.querySelectorAll('input[type="search"]').map(input=>input.id),kind==='property'?['location-input','f-street']:['location-input'],'Only the location and seller street queries use search semantics');
  if(kind==='property'){const street=t.document.getElementById('f-street');assert.equal(street.getAttribute('role'),'combobox');assert.equal(street.getAttribute('autocomplete'),'off');assert.equal(street.getAttribute('aria-autocomplete'),'list');}
  assert.equal(t.document.getElementById('f-title').type,'text');assert.equal(t.document.getElementById(kind==='property'?'f-price':'f-maxPrice').type,'number');assert.equal(t.document.getElementById('f-description').tagName,'TEXTAREA');
  let html=t.document.getElementById('modal-root').innerHTML;assert.doesNotMatch(html,/id="editor-state-\d|<small[^>]*>\s*(?:Kitöltve|Aktuális|Hátravan)/);assert.equal(t.document.getElementById('editor-step-button-0').getAttribute('aria-current'),'step');
  await editorAction(t,'editor-next');assert.equal(editorStep(t),1);assert.equal(t.document.getElementById('editor-step-button-0').getAttribute('data-state'),'completed');assert.equal(t.document.getElementById('editor-step-button-1').getAttribute('aria-current'),'step');
  assert.equal(t.document.getElementById('editor-step-status'),null,'The step count is represented by the named step menu, without a redundant sentence');
 }
});

test('discovery filters first show every configured search criterion read-only, including zero bounds and multiple choices',async()=>{
 const t=await setup({initialRaw:configuredCriteriaRaw('search'),captureTimers:true}),before=t.model.getState(),writes=[],save=t.model.saveEntity;t.model.saveEntity=(...args)=>{writes.push(args);return save(...args);};
 assert.match(t.document.getElementById('app').innerHTML,/<button[^>]*id="workspace-profile-summary"[^>]*data-action="active-criteria-summary"/);
 await t.click({action:'active-criteria-summary'});t.runTimers();assert.equal(t.document.activeElement.id,'criteria-summary-heading','The read-only overview starts at its heading');const html=t.document.getElementById('modal-root').innerHTML;
 assert.match(html,/class="criteria-summary"[^>]*data-kind="search"[^>]*data-id="own-s1"/);assert.match(html,/Beállított feltételek/);assert.match(html,/Minden feltétel &lt;keresés&gt; &amp; tér/);assert.doesNotMatch(html,/<form\b|<input\b|<select\b|<textarea\b|id="entity-form"/);
 assert.equal(criteriaRow(t,'type').text,'Lakás');assert.match(criteriaRow(t,'locationIds').text,/Debrecen/);assert.match(criteriaRow(t,'locationIds').text,/Budapest V\. kerület/);
 for(const key of ['minPrice','minArea'])assert.match(criteriaRow(t,key).text,/^0(?:\s|,|\.|$)/,`${key}=0 is a configured value`);
 assert.match(criteriaRow(t,'maxPrice').text,/120,5.*M Ft/);assert.match(criteriaRow(t,'maxArea').text,/150.*m²/);assert.match(criteriaRow(t,'minRooms').text,/1.*szoba/);assert.match(criteriaRow(t,'maxRooms').text,/6.*szoba/);
 for(const [key,values] of Object.entries({conditions:['Átlagos','Jó'],buildings:['Tégla','Panel'],constructionAges:['10 évnél fiatalabb','31–40 év közötti'],views:['Kertre néző','Panorámás'],heatingTypes:['Hőszivattyú','Fűtő klíma'],floors:['Szuterén','Földszint','8 vagy afölötti']}))for(const value of values)assert.ok(criteriaRow(t,key).text.includes(value),`${key} must show ${value}`);
 assert.equal(criteriaRow(t,'ceilingHeight').text,'3 m alatti');assert.equal(criteriaRow(t,'balcony').text,'Szükséges');assert.equal(criteriaRow(t,'elevator').text,'Szükséges');assert.equal(criteriaRow(t,'moveIn').text,'Azonnal');assert.equal(criteriaRow(t,'financing').text,'Saját forrásból');
 assert.match(criteriaRow(t,'description').html,/Csendes &lt;kert&gt; &amp; tágas tér\./);assert.doesNotMatch(html,/<keresés>|<kert>/);
 assert.deepEqual(t.model.getState(),before);assert.equal(writes.length,0,'Opening the overview neither saves nor debits');
 await t.click({action:'edit-criteria',kind:'search',id:'own-s1'});assert.ok(t.document.getElementById('entity-form'));assert.equal(t.document.getElementById('f-title').value,before.searches.find(item=>item.id==='own-s1').title);assert.equal(writes.length,0);
});

test('property filter overview shows saved details, known negative amenities and ground floor without treating them as missing',async()=>{
 const t=await setup({initialRaw:configuredCriteriaRaw('property')}),before=t.model.getState();await t.click({action:'active-criteria-summary'});let html=t.document.getElementById('modal-root').innerHTML;
 assert.match(html,/class="criteria-summary"[^>]*data-kind="property"[^>]*data-id="own-p1"/);assert.match(html,/Az ingatlan adatai/);assert.match(html,/Minden adat &lt;otthon&gt; &amp; fény/);assert.doesNotMatch(html,/<form\b|<input\b|<select\b|<textarea\b/);
 assert.equal(criteriaRow(t,'type').text,'Lakás');assert.match(criteriaRow(t,'locationId').text,/Budapest V\. kerület/);assert.equal(criteriaRow(t,'neighborhood').text,'Belváros');assert.match(criteriaRow(t,'address').text,/^1051, Nádor utca 12\./);assert.doesNotMatch(html,/data-summary-field="addressVisibility"|Cím megjelenítése/);
 assert.match(criteriaRow(t,'price').text,/92,5.*M Ft/);assert.match(criteriaRow(t,'area').text,/66,5.*m²/);assert.match(criteriaRow(t,'rooms').text,/2.*egész.*1.*fél/);assert.equal(criteriaRow(t,'floor').text,'Földszint');
 for(const [key,value] of Object.entries({condition:'Átlagos',building:'Tégla',constructionYear:`${new Date().getUTCFullYear()-35} körüli`,view:'Udvari',ceilingHeight:'3 m feletti',heatingType:'Nincs fűtés',energyRating:'BB'}))assert.equal(criteriaRow(t,key).text,value);
 for(const key of ['insulated','airConditioning','balcony'])assert.equal(criteriaRow(t,key).text,'Nincs',`${key}=false must remain distinguishable from unknown`);
 for(const key of ['solarPanels','elevator'])assert.equal(criteriaRow(t,key).text,'Van');
 for(const choice of ['Udvari beálló','Garázs'])assert.ok(criteriaRow(t,'parkingTypes').text.includes(choice));
 assert.match(criteriaRow(t,'images').html,/<img[^>]*src="https:\/\/example\.test\/elol\.jpg"/);assert.match(criteriaRow(t,'images').html,/https:\/\/example\.test\/udvar\.jpg/);assert.match(criteriaRow(t,'description').html,/Tágas &lt;belső&gt; &amp; csendes udvar\./);assert.deepEqual(t.model.getState(),before);
 await t.click({action:'close'});assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.deepEqual(t.model.getState(),before);
});

test('the owner summary annotates hidden address parts inline without a duplicate visibility row',async()=>{
 for(const [hideStreet,hideHouseNumber,note]of [[true,true,'(elrejtve)'],[false,true,'(házszám elrejtve)'],[false,false,'']]){
  const raw=configuredCriteriaRaw('property');Object.assign(raw.properties.find(item=>item.id==='own-p1'),{hideStreet,hideHouseNumber});const t=await setup({initialRaw:raw}),before=t.model.getState();await t.click({action:'active-criteria-summary'});
  const html=t.document.getElementById('modal-root').innerHTML,address=criteriaRow(t,'address').text;assert.ok(address.startsWith('1051, Nádor utca 12.'));assert.equal(address,'1051, Nádor utca 12.'+(note?' '+note:''));assert.doesNotMatch(html,/data-summary-field="addressVisibility"|Cím megjelenítése/);assert.deepEqual(t.model.getState(),before);
 }
});

test('the filter overview distinguishes unconstrained search bounds and house-only plot size',async()=>{
 const searchRaw=configuredCriteriaRaw('search');Object.assign(searchRaw.searches.find(item=>item.id==='own-s1'),{minPrice:null,maxArea:null,maxRooms:null,balcony:false,elevator:false});
 const search=await setup({initialRaw:searchRaw});await search.click({action:'active-criteria-summary'});
 for(const key of ['minPrice','maxArea','maxRooms'])assert.equal(criteriaRow(search,key).text,'Nincs megkötés',`${key}=null must never become zero or a synthetic maximum`);
 for(const key of ['balcony','elevator'])assert.equal(criteriaRow(search,key).text,'Nem feltétel');
 const propertyRaw=configuredCriteriaRaw('property');Object.assign(propertyRaw.properties.find(item=>item.id==='own-p1'),{type:'Ház',lotArea:650,floor:null,balcony:false,elevator:false});
 const property=await setup({initialRaw:propertyRaw});await property.click({action:'active-criteria-summary'});assert.match(criteriaRow(property,'lotArea').text,/650.*m²/);
 assert.doesNotMatch(property.document.getElementById('modal-root').innerHTML,/data-summary-field="(?:floor|balcony|elevator)"/,'House summaries retain the existing applicability rules');
});

test('a stale filter-summary edit action cannot open an inactive, foreign or replaced profile',async()=>{
 const t=await setup({initialRaw:configuredCriteriaRaw('search')}),writes=[],save=t.model.saveEntity;t.model.saveEntity=(...args)=>{writes.push(args);return save(...args);};
 await t.click({action:'active-criteria-summary'});await t.model.activate('search','own-s2');const before=t.model.getState();
 await t.click({action:'edit-criteria',kind:'search',id:'own-s1'});assert.equal(t.document.getElementById('entity-form'),null);assert.equal(writes.length,0);assert.deepEqual(t.model.getState(),before,'An active change outside the cached workspace must also invalidate the summary');
 await t.click({action:'edit-criteria',kind:'search',id:'s1'});assert.equal(t.document.getElementById('entity-form'),null);assert.equal(writes.length,0);
 await t.ui.render();await t.click({action:'active-criteria-summary'});const getState=t.model.getState;let release;
 t.model.getState=async()=>{const snapshot=getState();await new Promise(resolve=>{release=resolve;});return snapshot;};
 const pending=t.click({action:'edit-criteria',kind:'search',id:'own-s2'});await settle();assert.equal(typeof release,'function');
 t.ui.openModal('<h2>Másik megnyitott ablak</h2>');t.model.getState=getState;release();await pending;
 assert.match(t.document.getElementById('modal-root').innerHTML,/Másik megnyitott ablak/);assert.equal(t.document.getElementById('entity-form'),null);assert.equal(writes.length,0);
});

test('editing unrelated fields preserves legacy exact address and financing in the actual save payload',async()=>{
 for(const kind of ['property','search']){
  const t=await setup({initialRaw:configuredCriteriaRaw(kind)}),id=kind==='property'?'own-p1':'own-s1',field=kind==='property'?'address':'financing',collection=kind==='property'?'properties':'searches',before=t.model.getState()[collection].find(item=>item.id===id),calls=[],save=t.model.saveEntity;
  t.model.saveEntity=(savedKind,data,savedId)=>{calls.push({kind:savedKind,data:JSON.parse(JSON.stringify(data)),id:savedId});return save(savedKind,data,savedId);};
  await t.click({action:'active-criteria-summary'});await t.click({action:'edit-criteria',kind,id});await advanceEditor(t,5);t.document.getElementById('f-description').value='Csak a leírást módosítom, a meglévő adatok megmaradnak.';submitEditor(t);await settle();
  assert.equal(calls.length,1);assert.equal(calls[0].kind,kind);assert.equal(calls[0].id,id);assert.equal(calls[0].data[field],before[field],`The API update must receive the unchanged ${field}, even though it has no editable input`);
  assert.equal(t.model.getState()[collection].find(item=>item.id===id)[field],before[field]);
 }
});

test('anonymous search wizard is a page and restores every saved topic and partial query',async()=>{
 let draft=onboardingHelpers.createDraft('search',{title:'Saját otthon',type:'Lakás',locationIds:['city:Debrecen'],minPrice:null,maxPrice:'91.5',minArea:'40',maxArea:'',minRooms:null,maxRooms:'3',description:'Csendes környék',conditions:['Jó állapotú']},{editor:{locations:[getLocation('city:Debrecen')],query:'Csapó',completedSteps:[0,1,2],titleGenerated:false}});
 draft=onboardingHelpers.updateDraft(draft,{step:3});
 const t=await setup({hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}});
 assert.equal(t.document.currentModal,null);assert.equal(editorStep(t),3);
 assert.equal(t.document.getElementById('f-title').value,'Saját otthon');
 assert.equal(t.document.getElementById('location-input').value,'Csapó');
 assert.equal(t.document.getElementById('f-minRooms').value,'');
 assert.equal(t.document.getElementById('f-maxPrice').value,'91.5');
 assert.match(t.document.getElementById('location-chips').innerHTML,/Debrecen/);
 const form=t.document.getElementById('entity-form');
 t.document.getElementById('f-description').value='Új, még befejezetlen leírás';
 form.handlers.input({target:t.document.getElementById('f-description')});
 const saved=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));
 assert.equal(saved.step,3);assert.equal(saved.data.description,'Új, még befejezetlen leírás');assert.equal(saved.editor.query,'Csapó');
 await t.click({action:'landing'});
 const preserved=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));assert.equal(preserved.data.description,'Új, még befejezetlen leírás');
 t.ctx.location.hash='#onboarding';await t.ui.render();assert.equal(editorStep(t),3);assert.equal(t.document.getElementById('location-input').value,'Csapó');
});

test('anonymous final validation freezes the completed draft before registration and never saves intermediate topics',async()=>{
 let draft=onboardingHelpers.createDraft('search',{title:'Első saját keresésem',type:'Lakás',locationIds:['city:Debrecen'],minPrice:null,maxPrice:90,minArea:40,maxArea:null,minRooms:null,maxRooms:3,moveIn:'Rugalmas'},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:false}});
 draft=onboardingHelpers.updateDraft(draft,{step:5});
 let saves=0;
 const t=await setup({hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:async()=>{saves++;}}});
 await submitEditor(t);
 assert.equal(t.ctx.location.hash,'#register');assert.ok(t.document.getElementById('hosted-auth-form'));assert.equal(saves,0);
 const saved=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));
 assert.equal(saved.phase,'awaiting-auth');assert.equal(saved.completedData.title,'Első saját keresésem');assert.equal(saved.completedData.minPrice,null);assert.equal(saved.completedData.minRooms,null);assert.match(saved.creationRequestId,/^[\da-f-]{36}$/);assert.equal(saved.expectedEmail,undefined);
 assert.equal(saved.data.password,undefined);assert.equal(saved.data.token,undefined);
});

test('authenticated public wizards create each profile directly with one receipt and wait for explicit discovery',async context=>{
 for(const kind of ['search','property'])await context.test(kind,async()=>{
  const data=kind==='search'?{title:'Bejelentkezve készített keresés',type:'Lakás',locationIds:['city:Debrecen'],minPrice:null,maxPrice:90,minArea:40,maxArea:null,minRooms:null,maxRooms:3}:{title:'Bejelentkezve készített ingatlan',type:'Ház',locationId:'city:Debrecen',street:testStreetName(),houseNumber:'12',price:70,area:90,lotArea:450,rooms:3,wholeRooms:3,halfRooms:0,condition:'Jó',images:[]};
  const draft=onboardingHelpers.updateDraft(onboardingHelpers.createDraft(kind,data,{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:false,completedSteps:[0,1,2,3,4]}}),{step:5}),local=createModel({getItem:()=>null,setItem(){}}),before=local.getState(),requests=[];let releaseSave;
  const t=await setup({hosted:true,authenticated:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{getState:()=>local.getState(),saveEntity:async(...args)=>{requests.push(args);await new Promise(resolve=>{releaseSave=resolve;});return local.saveEntity(...args);},activate:(...args)=>local.activate(...args)}});
  assert.ok(t.document.getElementById('onboarding-page'));assert.equal(t.document.currentModal,null);for(const id of ['editor-save','editor-save-top'])assert.match(t.document.getElementById('app').innerHTML,new RegExp('id="'+id+'"[^>]*>[\\s\\S]*?Létrehozás<\\/button>'));
  const pending=submitEditor(t);await settle();assert.equal(requests.length,1);const receipt=storedOnboarding(t);assert.equal(receipt.phase,'saving');assert.equal(receipt.ownerId,before.user.id);assert.equal(receipt.expectedEmail,undefined);assert.equal(receipt.creationRequestId,draft.creationRequestId);assert.equal(t.document.getElementById('hosted-auth-form'),null,'A current authenticated user never returns to registration');
  assert.equal(requests[0][0],kind);assert.equal(requests[0][2],undefined);assert.equal(requests[0][3].creationRequestId,draft.creationRequestId);assert.equal(requests[0][1].title,data.title);
  releaseSave();await pending;await settle();
  const saved=local.getState()[kind==='property'?'properties':'searches'].find(row=>row.title===data.title);assert.ok(saved);assert.equal(requests.length,1);assert.equal(storedOnboarding(t),null);assert.equal(t.ctx.location.hash,kind==='property'?'#properties':'#searches');assert.deepEqual(local.getState().active,before.active,'Creation keeps the previous profile until discovery is chosen');assert.equal(local.getState().credits,before.credits);
  assert.match(t.document.getElementById('modal-root').innerHTML,new RegExp('data-action="discover-'+kind+'" data-id="'+saved.id+'"'));
  await t.click({action:'close'});assert.deepEqual(local.getState().active,before.active,'Dismissing the confirmation keeps the current profile');
 });
});

test('authenticated standalone creation recovers an uncertain save on reload without a second profile or registration',async()=>{
 const data={title:'Egyszer létrejövő saját keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40},draft=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('search',data,{editor:{locations:[getLocation('city:Debrecen')],completedSteps:[0,1,2,3,4]}}),{step:5}),local=createModel({getItem:()=>null,setItem(){}}),before=local.getState(),sharedStorage=new Map([[onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(draft)]]),requests=[];let fail=true;
 const overrides={getState:()=>local.getState(),saveEntity:async(...args)=>{requests.push(args);const saved=local.saveEntity(...args);if(fail)throw new Error('A mentés válasza megszakadt.');return saved;}};
 const first=await setup({hosted:true,authenticated:true,hash:'#onboarding',regionStorage:sharedStorage,apiOverrides:overrides});await submitEditor(first);await settle();assert.match(first.document.getElementById('app').innerHTML,/A mentés válasza megszakadt/);assert.equal(storedOnboarding(first).phase,'saving');assert.equal(local.getState().searches.length,before.searches.length+1);
 fail=false;const reloaded=await setup({hosted:true,authenticated:true,hash:'#onboarding',regionStorage:sharedStorage,apiOverrides:overrides});await settle();assert.ok(reloaded.document.getElementById('onboarding-save-error'));assert.equal(storedOnboarding(reloaded).creationRequestId,draft.creationRequestId);await reloaded.click({action:'onboarding-save-retry'});await settle();
 assert.equal(reloaded.document.getElementById('hosted-auth-form'),null);assert.equal(reloaded.ctx.location.hash,'#searches',reloaded.document.getElementById('app').innerHTML.replace(/<[^>]*>/g,' ').replace(/\s+/g,' '));assert.match(reloaded.document.getElementById('modal-root').innerHTML,/Elkészült a keresésed/);assert.equal(sharedStorage.has(onboardingHelpers.DRAFT_STORAGE_KEY),false);assert.equal(local.getState().searches.length,before.searches.length+1);assert.deepEqual(requests.map(args=>args[3].creationRequestId),[draft.creationRequestId,draft.creationRequestId]);assert.deepEqual(local.getState().active,before.active);assert.equal(local.getState().credits,before.credits);
 await reloaded.ui.render();await settle();assert.equal(requests.length,2,'A consumed draft cannot be posted again during a later render');assert.equal(sharedStorage.has(onboardingHelpers.DRAFT_STORAGE_KEY),false);
});

test('workspace create entrypoints share the standalone wizard and preserve its draft before completion',async context=>{
 for(const entry of [{kind:'property',page:'properties'},{kind:'search',page:'searches'},{kind:'property',page:'discover',chooser:true},{kind:'search',page:'messages',chooser:true}])await context.test(entry.page+' '+entry.kind,async()=>{
  const t=await setup(),before=t.model.getState();await t.ui.changePage(entry.page);if(entry.chooser)await t.click({action:'new-profile'});await t.click({action:'new',kind:entry.kind});await settle();
  assert.equal(t.ctx.location.hash,'#onboarding');assert.ok(t.document.getElementById('onboarding-page'));assert.equal(t.document.currentModal,null);assert.equal(t.document.getElementById('sidebar'),null);assert.ok(t.document.getElementById('app').innerHTML.includes(entry.kind==='property'?'Milyen ingatlanod van?':'Milyen otthonra vágysz?'));
  await chooseLocation(t,'city:Debrecen');const draft=storedOnboarding(t);assert.equal(draft.kind,entry.kind);assert.match(draft.creationRequestId,/^[\da-f-]{36}$/);assert.equal(draft.phase,'editing');assert.deepEqual(t.model.getState(),before,'Opening and partially completing a wizard cannot create, activate or charge');
 });
});

test('authenticated final creation fences a fresh account lookup against route, session and owner changes',async context=>{
 for(const fence of ['route','session','owner'])await context.test(fence,async()=>{
  const data={title:'Még nem véglegesített keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40},draft=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('search',data,{editor:{locations:[getLocation('city:Debrecen')],completedSteps:[0,1,2,3,4]}}),{step:5}),local=createModel({getItem:()=>null,setItem(){}});let hold=false,releaseState,writes=0,heldReads=0;
  const t=await setup({hosted:true,authenticated:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft),'otthonra.api':'original-session'},apiOverrides:{userId:local.getState().user.id,getState:async()=>hold?(heldReads++,await new Promise(resolve=>{releaseState=resolve;})):local.getState(),saveEntity:async()=>{writes++;throw new Error('A stale form must not create a profile.');}}});
  const form=t.document.getElementById('entity-form');hold=true;const pending=submitEditor(t);await settle();assert.equal(heldReads,1);assert.equal(form.getAttribute('aria-busy'),'true');assert.equal(storedOnboarding(t).phase,'editing','The editable payload stays unfrozen until its owner is rechecked');await submitEditor(t);assert.equal(heldReads,1,'A second final action cannot create another account lookup or request');
  const snapshot=local.getState();if(fence==='route'){hold=false;await t.click({action:'landing'});}else if(fence==='session')t.regionStorage.set('otthonra.api','replacement-session');else snapshot.user={...snapshot.user,id:'different-owner',email:'other@example.hu'};
  releaseState(snapshot);await pending;await settle();assert.equal(writes,0);assert.equal(storedOnboarding(t).phase,'editing');assert.equal(storedOnboarding(t).creationRequestId,draft.creationRequestId);assert.doesNotMatch(t.document.getElementById('modal-root').innerHTML,/data-action="discover-search"/);if(fence==='route')assert.equal(t.ctx.location.hash,'#landing');
 });
});

test('completed onboarding saves once after matching authentication and waits for explicit discovery activation',async()=>{
 const data={title:'Vendégből mentett keresés',type:'Lakás',locationIds:['city:Debrecen'],minPrice:null,maxPrice:90,minArea:40,maxArea:null,minRooms:null,maxRooms:3};
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data));
 let saves=0,activated=0,received;
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:async(...args)=>{saves++;received=args;return{id:'saved-guest-search',...data};},activate:async()=>{activated++;}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};
 await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(saves,1);assert.equal(activated,0);assert.equal(received[0],'search');assert.equal(received[3].creationRequestId,draft.creationRequestId);
 assert.equal(t.regionStorage.has(onboardingHelpers.DRAFT_STORAGE_KEY),false);assert.equal(t.ctx.location.hash,'#searches');
 assert.match(t.document.getElementById('modal-root').innerHTML,/Elkészült a keresésed/);
 assert.match(t.document.getElementById('modal-root').innerHTML,/data-action="discover-search" data-id="saved-guest-search"/);
});

test('a first profile selected during onboarding creation loads normally without switching progress',async()=>{
 const data={title:'Az első saját keresés',type:'Lakás',locationIds:['city:Debrecen'],minPrice:null,maxPrice:90,minArea:40,maxArea:null,minRooms:null,maxRooms:3},draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data));
 let current={...createModel({getItem:()=>null,setItem:()=>{}}).getState(),active:{kind:'search',id:null},properties:[],searches:[]},activations=0;
 const t=await setup({hosted:true,hash:'#register',captureTimers:true,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{getState:async()=>current,matches:async()=>[],saveEntity:async()=>{const saved={id:'first-owned-search',ownerId:current.user.id,...data};current={...current,active:{kind:'search',id:saved.id},searches:[saved]};return saved;},activate:async()=>{activations++;}}});
 assert.equal(t.document.getElementById('active-profile-progress'),null);
 const form=t.document.getElementById('hosted-auth-form');form.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(activations,0);assert.equal(t.ui.getModelState().active.id,'first-owned-search');assert.equal(t.document.getElementById('active-profile-progress'),null);assert.match(t.document.getElementById('modal-root').innerHTML,/Elkészült a keresésed/);assert.equal(t.ctx.location.hash,'#searches');assert.equal(t.timers.filter(timer=>timer.delay===2200).length,0);
});

test('failed completed-draft save preserves a stable request and retries only for its bound account',async()=>{
 const data={title:'Biztosan megmaradó keresés',type:'Lakás',locationIds:['city:Debrecen'],minPrice:null,maxPrice:90,minArea:40,maxArea:null,minRooms:null,maxRooms:3};
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data));
 const requests=[];let fail=true;
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:async(kind,payload,id,options)=>{requests.push(options.creationRequestId);if(fail)throw new Error('Ideiglenes hiba');return{id:'retry-saved',...payload};}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};
 await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.match(t.document.getElementById('onboarding-save-error').innerHTML||t.document.getElementById('app').innerHTML,/Ideiglenes hiba/);
 const pending=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));assert.equal(pending.phase,'saving');assert.equal(pending.ownerId,'me');assert.equal(pending.expectedEmail,undefined);
 fail=false;await t.click({action:'onboarding-save-retry'});
 assert.deepEqual(requests,[draft.creationRequestId,draft.creationRequestId]);assert.equal(t.regionStorage.has(onboardingHelpers.DRAFT_STORAGE_KEY),false);
});

test('a registered seller creates the property before uploading photos and retries a failed upload without another property',async()=>{
 const data={title:'Nyolc képpel előkészített telek',type:'Telek',locationId:'city:Debrecen',price:30,area:450,images:[],photoCapacity:10};
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.updateDraft(onboardingHelpers.createDraft('property',data,{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:false,completedSteps:[0,1,2,3,4]}}),{step:3}));
 const requests=[],photoAttempts=[],events=[],progress={active:false,cleared:0,updates:[],update(value){this.active=true;this.updates.push({...value});},saving(){this.active=true;},clear(){this.active=false;this.cleared++;}};let failPhotos=true;
 const failed=Object.assign(apiError('A 7. fénykép (hetedik.jpg) feltöltése nem sikerült. 6 kép feltöltve; a képeket megőriztük.',503),{propertyPhotoUpload:{completed:6,total:8,current:7,name:'hetedik.jpg'}});
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},
  createPhotoUploadProgress:()=>progress,prepareStoredPropertyPhotos:async(scope,options)=>{events.push('upload');photoAttempts.push({scope,owner:options.ownerKey});const current=storedOnboarding(t);assert.equal(current.phase,'uploading-photos');assert.equal(current.savedEntityId,'photo-owner-property');assert.equal(current.ownerId,'me');if(failPhotos){options.onProgress({phase:'uploading',...failed.propertyPhotoUpload});throw failed;}return{images:['https://photos.example.test/verified.webp'],photoCapacity:10,photoPurchaseCredits:0};},
  apiOverrides:{saveEntity:async(kind,payload,id,options)=>{requests.push({kind,payload:structuredClone(payload),id,key:options?.creationRequestId});events.push(id?'attach':'create');return{id:id||'photo-owner-property',ownerId:'me',...payload};}}});
 const prepared=onboardingHelpers.loadDraft(t.ctx.localStorage),auth=t.document.getElementById('hosted-auth-form');auth.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};
 await auth.handlers.submit({preventDefault(){},currentTarget:auth});await settle();
 assert.deepEqual(events,['create','upload']);assert.deepEqual(photoAttempts,[{scope:draft.id,owner:'me'}]);assert.equal(requests.length,1);assert.deepEqual(requests[0].payload.images,[]);assert.equal(requests[0].payload.photoCapacity,10);assert.equal(progress.active,false);assert.ok(progress.cleared>0,'Failure must release the blocking photo dialog before showing recovery controls');assert.equal(progress.updates.at(-1).current,7);
 const error=t.document.getElementById('onboarding-save-error');assert.ok(error);assert.equal(error.getAttribute('role'),'alert');assert.match(t.document.getElementById('app').innerHTML,/7\. fénykép[\s\S]*hetedik\.jpg[\s\S]*6 kép/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/data-action="onboarding-edit"/);assert.match(t.document.getElementById('app').innerHTML,/data-action="onboarding-save-retry"/);
 const retained=storedOnboarding(t);assert.equal(retained.phase,'uploading-photos');assert.equal(retained.savedEntityId,'photo-owner-property');assert.equal(retained.id,draft.id);assert.equal(retained.creationRequestId,draft.creationRequestId);assert.deepEqual(retained.completedData,prepared.completedData);assert.equal(retained.step,draft.step,'A failed upload cannot introduce an editor navigation or change the completed topic');assert.equal(t.document.getElementById('entity-form'),null);assert.equal(t.connected.length,1);
 failPhotos=false;await t.click({action:'onboarding-save-retry'});await settle();assert.deepEqual(events,['create','upload','upload','attach']);assert.equal(requests.filter(request=>!request.id).length,1);assert.equal(requests.at(-1).id,'photo-owner-property');assert.deepEqual(requests.at(-1).payload.images,['https://photos.example.test/verified.webp']);assert.equal(storedOnboarding(t),null);
});

test('uncertain creation and photo attachment responses retry their own immutable checkpoint without duplicate properties or uploads',async()=>{
 const images=Array.from({length:8},(_,index)=>'https://photos.example.test/acknowledged-'+index+'.webp');
 const data={title:'Lépésenként mentett fényképes ingatlan',type:'Ház',locationId:'city:Debrecen',street:testStreetName(),houseNumber:'12',price:70,area:90,lotArea:450,rooms:3,condition:'Jó',images:[]};
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',data)),requests=[],events=[];let photoAttempts=0,failCreate=true,failAttach=true,creatingSnapshot=null;
 const progress={active:false,update(){this.active=true;},saving(){this.active=true;},clear(){this.active=false;}};
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},createPhotoUploadProgress:()=>progress,
  prepareStoredPropertyPhotos:async(_scope,options)=>{photoAttempts++;events.push('upload');assert.equal(storedOnboarding(t).savedEntityId,'created-before-photos');options.onProgress({phase:'saving',completed:8,total:8,current:8});return {images,photoCapacity:10,photoPurchaseCredits:0,revision:9};},
  apiOverrides:{saveEntity:async(kind,payload,id,options)=>{requests.push({kind,payload:structuredClone(payload),id,receipt:options?.creationRequestId});events.push(id?'attach':'create');if(!id&&creatingSnapshot)assert.equal(storedOnboarding(t).updatedAt,creatingSnapshot.updatedAt,'Replaying a submitted creation must not rewrite its checkpoint timestamp and invalidate a sibling tab');if(!id&&failCreate)throw apiError('A létrehozás visszaigazolása nem érkezett meg.',503);if(id&&failAttach)throw apiError('A képek hozzárendelésének visszaigazolása nem érkezett meg.',503);return{id:id||'created-before-photos',ownerId:'me',...payload};}}});
 const auth=t.document.getElementById('hosted-auth-form');auth.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};
 await auth.handlers.submit({preventDefault(){},currentTarget:auth});await settle();
 assert.deepEqual(events,['create']);assert.equal(photoAttempts,0,'A lost property-creation acknowledgement cannot start photo uploads');assert.equal(progress.active,false);assert.equal(t.document.getElementById('onboarding-save-error').getAttribute('role'),'alert');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/data-action="onboarding-edit"/);
 const creating=storedOnboarding(t);creatingSnapshot=creating;assert.equal(creating.phase,'saving');assert.equal(creating.creationRequestId,draft.creationRequestId);assert.deepEqual(creating.creationData.images,[]);assert.deepEqual(requests[0].payload,creating.creationData);
 await t.click({action:'onboarding-edit'});await settle();assert.equal(t.document.getElementById('entity-form'),null);assert.deepEqual(storedOnboarding(t),creating,'Even a stale edit action cannot unfreeze an uncertain creation');
 failCreate=false;await t.click({action:'onboarding-save-retry'});await settle();assert.deepEqual(events,['create','create','upload','attach']);assert.equal(photoAttempts,1);assert.deepEqual(requests[0],requests[1]);
 const attaching=storedOnboarding(t);assert.equal(attaching.phase,'uploading-photos');assert.equal(attaching.savedEntityId,'created-before-photos');assert.deepEqual(attaching.photoData.images,images);const attachment=requests.at(-1);assert.equal(attachment.id,'created-before-photos');assert.deepEqual(attachment.payload.images,images);
 failAttach=false;await t.click({action:'onboarding-save-retry'});await settle();assert.deepEqual(events,['create','create','upload','attach','attach']);assert.equal(photoAttempts,1,'A lost attachment response retries its acknowledged URLs instead of uploading again');assert.deepEqual(requests.at(-1),attachment);assert.equal(requests.filter(request=>!request.id).length,2);assert.equal(storedOnboarding(t),null);
});

async function pendingPhotoPaymentFixture({balance=2,cardRequired=false,lostCreation=false,lostWallet=false}={}){
 const purchaseId='90000000-0000-4000-8000-000000000001',orderId='70000000-0000-4000-8000-000000000001',baseline=createModel({getItem:()=>null,setItem(){}}).getState(),data={title:'Fizetésre váró fényképes telek',type:'Telek',locationId:'city:Debrecen',price:30,area:450,images:[],photoCapacity:12},draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',data)),images=Array.from({length:12},(_,i)=>'https://photos.example.test/paid-'+i+'.webp'),events=[],writes=[],payments=[],ledger=[];let credits=balance,status='pending',method=null,row=null,uploads=0,terms=0;
 const activate=paymentMethod=>{if(status==='active')return;method=paymentMethod;if(paymentMethod==='card'){credits+=2;ledger.push(2);}else if(cardRequired||credits<2)throw apiError('Nincs elegendő kredited vagy ez a fizetési mód nem használható.',402);credits-=2;ledger.push(-2);status='active';row={...row,photoCapacity:12,photoSlots:[1,2].map(n=>({id:`80000000-0000-4000-8000-${String(n).padStart(12,'0')}`,url:null,expiresAt:'2099-01-01T00:00:00.000Z',expired:false})),pendingPhotoPurchaseIds:[],pendingPhotoSlotCount:0};};
 const receipt=()=>({purchase:{id:purchaseId,propertyId:'reserved-property',status,quantity:2,creditsRequired:2,amountMinor:50000,currency:'huf',creditPaymentAllowed:!cardRequired,cardRequired,paymentMethod:method},property:structuredClone(row),credits});
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},connectApi:async()=>events.push('auth'),prepareStoredPropertyPhotoTerms:async()=>{terms++;events.push('terms');assert.equal(t.getSelectedModel(),t.model);return{photoCapacity:12,photoPurchaseCredits:2};},prepareStoredPropertyPhotos:async(_scope,options)=>{uploads++;events.push('upload');assert.equal(status,'active');assert.equal(options.basePhotoCapacity,12);assert.equal(options.photoSlots.length,2);assert.equal(storedOnboarding(t).phase,'uploading-photos');return{images,photoCapacity:12,photoPurchaseCredits:0};},apiOverrides:{getState:()=>({...baseline,credits,properties:[...baseline.properties,...(row?[row]:[])]}),saveEntity:async(kind,payload,id,options)=>{events.push(id?'attach':'create');writes.push({kind,payload:structuredClone(payload),id,key:options?.creationRequestId});if(!id){assert.deepEqual(payload.images,[]);if(!row)row={...payload,id:'reserved-property',ownerId:baseline.user.id,photoCapacity:10,photoSlots:[],pendingPhotoPurchaseIds:[purchaseId],pendingPhotoSlotCount:2};if(lostCreation){lostCreation=false;throw apiError('A hirdetés mentésének válasza elveszett.',503);}return structuredClone(row);}assert.equal(status,'active');assert.equal(id,'reserved-property');assert.equal(payload.photoPurchaseCredits,0);row={...row,...payload};return structuredClone(row);},attachPropertyPhotos:async(id,payload)=>{events.push('attach');assert.deepEqual(Object.keys(payload),['images']);assert.equal(status,'active');assert.equal(id,'reserved-property');writes.push({kind:'property',payload:structuredClone(payload),id});row={...row,images:[...payload.images]};return structuredClone(row);},getPhotoPurchase:async(id,key)=>{events.push('status');assert.equal(id,'reserved-property');assert.equal(key,purchaseId);return receipt();},payPhotoPurchaseCredits:async(id,key,{requestId})=>{payments.push({id,key,requestId});events.push('wallet');activate('credits');if(lostWallet){lostWallet=false;throw apiError('A fizetés visszaigazolása elveszett.',503);}return receipt();},checkoutPhotoPurchase:async(id,key,{requestId})=>{payments.push({id,key,requestId});events.push('checkout');return{purchaseId,orderId,paid:false,checkoutUrl:'https://checkout.stripe.com/c/photo-credit-purchase'};}}});
 const authenticate=async()=>{const form=t.document.getElementById('hosted-auth-form');form.values={...hostedCredentials,email:'paid-owner@example.hu',firstName:'Anna',phone:'+36 30 555 0197'};await form.handlers.submit({preventDefault(){},currentTarget:form});await settle();};
 return{t,draft,images,events,writes,payments,ledger,authenticate,completeCard:()=>activate('card'),editProperty:patch=>{row={...row,...patch};},setBalance:value=>{credits=value;},get credits(){return credits;},get uploads(){return uploads;},get terms(){return terms;},get row(){return row;}};
}
test('an existing account creates the ad and unpaid places before choosing wallet payment and uploading',async()=>{
 const f=await pendingPhotoPaymentFixture();assert.deepEqual(f.events,[]);await f.authenticate();const pending=storedOnboarding(f.t);assert.equal(pending.phase,'awaiting-photo-payment');assert.equal(pending.savedEntityId,'reserved-property');assert.equal(f.credits,2);assert.equal(f.uploads,0);assert.deepEqual(f.ledger,[]);assert.equal(f.writes.length,1);assert.equal(f.row.photoCapacity,10);assert.equal(f.row.pendingPhotoSlotCount,2);assert.match(f.t.document.getElementById('app').innerHTML,/data-action="onboarding-pay-credits"/);
 await f.t.click({action:'onboarding-pay-credits'});await settle();assert.equal(f.credits,0);assert.deepEqual(f.ledger,[-2]);assert.equal(f.uploads,1);assert.equal(f.writes.length,2);assert.equal(f.writes[1].id,'reserved-property');assert.deepEqual(f.writes[1].payload.images,f.images);assert.equal(f.payments[0].requestId,pending.paymentRequestId);assert.equal(storedOnboarding(f.t),null);
});
test('new-account card payment preserves starter credits and only server activation releases uploads',async()=>{
 const f=await pendingPhotoPaymentFixture({balance:5,cardRequired:true});await f.authenticate();assert.doesNotMatch(f.t.document.getElementById('app').innerHTML,/data-action="onboarding-pay-credits"/);const pending=storedOnboarding(f.t);await f.t.click({action:'onboarding-pay-card'});assert.deepEqual(f.t.navigations,['https://checkout.stripe.com/c/photo-credit-purchase']);assert.equal(f.credits,5);assert.equal(f.uploads,0);assert.deepEqual(f.ledger,[]);
 // Returning from checkout still sees a pending backend receipt and cannot grant rights.
 await f.t.click({action:'onboarding-save-retry'});await settle();assert.equal(storedOnboarding(f.t).phase,'awaiting-photo-payment');assert.equal(f.uploads,0);assert.equal(storedOnboarding(f.t).paymentRequestId,pending.paymentRequestId);
 f.editProperty({title:'Közben másik lapon átírt cím',price:71});f.completeCard();await f.t.click({action:'onboarding-save-retry'});await settle();assert.equal(f.row.title,'Közben másik lapon átírt cím');assert.equal(f.row.price,71);assert.equal(f.credits,5);assert.deepEqual(f.ledger,[2,-2]);assert.equal(f.uploads,1);assert.equal(f.writes.length,2);assert.equal(storedOnboarding(f.t),null);
});
test('insufficient credit retains the created ad and reservation until later payment',async()=>{
 const f=await pendingPhotoPaymentFixture({balance:0});await f.authenticate();const pending=storedOnboarding(f.t);assert.equal(pending.phase,'awaiting-photo-payment');assert.equal(f.writes.length,1);assert.equal(f.uploads,0);assert.equal(f.row.pendingPhotoSlotCount,2);assert.equal(f.row.photoSlots.length,0);assert.deepEqual(f.ledger,[]);assert.doesNotMatch(f.t.document.getElementById('app').innerHTML,/data-action="onboarding-pay-credits"/);assert.match(f.t.document.getElementById('app').innerHTML,/data-action="onboarding-pay-card"/);
 f.setBalance(2);await f.t.click({action:'onboarding-save-retry'});await f.t.click({action:'onboarding-pay-credits'});await settle();assert.equal(f.credits,0);assert.equal(f.writes.filter(write=>!write.id).length,1);assert.equal(f.payments[0].requestId,pending.paymentRequestId);assert.equal(f.uploads,1);assert.equal(storedOnboarding(f.t),null);
});
test('a lost creation reply replays the same unpaid reservation without another quote or upload',async()=>{
 const f=await pendingPhotoPaymentFixture({balance:0,lostCreation:true});await f.authenticate();const pending=storedOnboarding(f.t);assert.equal(pending.phase,'saving');assert.equal(f.credits,0);assert.equal(f.uploads,0);assert.deepEqual(f.ledger,[]);assert.equal(f.terms,1);await f.t.click({action:'onboarding-save-retry'});await settle();assert.equal(f.terms,1);assert.equal(f.writes.length,2);assert.deepEqual(f.writes[0],f.writes[1]);assert.equal(storedOnboarding(f.t).phase,'awaiting-photo-payment');assert.equal(f.row.pendingPhotoSlotCount,2);assert.equal(f.uploads,0);assert.equal(f.credits,0);
});
test('a lost wallet confirmation retries its stable payment request without a second debit',async()=>{
 const f=await pendingPhotoPaymentFixture({lostWallet:true});await f.authenticate();const pending=storedOnboarding(f.t);await f.t.click({action:'onboarding-pay-credits'});assert.equal(f.credits,0);assert.deepEqual(f.ledger,[-2]);assert.equal(f.uploads,0);assert.equal(storedOnboarding(f.t).phase,'awaiting-photo-payment');await f.t.click({action:'onboarding-pay-credits'});await settle();assert.equal(f.payments.length,2);assert.equal(f.payments[0].requestId,pending.paymentRequestId);assert.equal(f.payments[1].requestId,pending.paymentRequestId);assert.deepEqual(f.ledger,[-2]);assert.equal(f.uploads,1);assert.equal(storedOnboarding(f.t),null);
});

test('late photo-payment responses and focus events cannot replace another page or launch an abandoned checkout',async context=>{
 for(const method of ['credits','card'])await context.test(method,async()=>{
  const f=await pendingPhotoPaymentFixture();await f.authenticate();const old=f.t.model[method==='credits'?'payPhotoPurchaseCredits':'checkoutPhotoPurchase'];let release;f.t.model[method==='credits'?'payPhotoPurchaseCredits':'checkoutPhotoPurchase']=async(...args)=>{const receipt=await old(...args);await new Promise(resolve=>{release=resolve;});return receipt;};
  const pending=f.t.click({action:method==='credits'?'onboarding-pay-credits':'onboarding-pay-card'});await settle();await f.t.click({page:'settings'});const settings=f.t.document.getElementById('profile-form'),name=f.t.document.getElementById('f-name');name.value='A most szerkesztett név';formInputEvent(f.t,name,'input');await f.t.windowEvents.focus({type:'focus'});await settle();assert.equal(f.t.document.getElementById('profile-form'),settings);
  release();await pending;await settle();assert.equal(f.t.ctx.location.hash,'#settings');assert.equal(f.t.document.getElementById('profile-form'),settings);assert.equal(name.value,'A most szerkesztett név');assert.equal(f.uploads,0);assert.deepEqual(f.t.navigations,[]);assert.equal(storedOnboarding(f.t).phase,'awaiting-photo-payment');
 });
});

test('late property creation, upload errors and attachment acknowledgements preserve a newly opened page',async context=>{
 for(const stage of ['create','upload','attach'])await context.test(stage,async()=>{
  const data={title:'Az előző oldal fényképes telke',type:'Telek',locationId:'city:Debrecen',price:30,area:450,images:[],photoCapacity:10},draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',data)),images=['https://photos.example.test/late-ack.webp'],writes=[];let release,reject,uploads=0;
  const wait=()=>new Promise((resolve,rejectOperation)=>{release=resolve;reject=rejectOperation;});
  const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},prepareStoredPropertyPhotos:async()=>{uploads++;if(stage==='upload')return await wait();return{images,photoCapacity:10,photoPurchaseCredits:0};},apiOverrides:{saveEntity:async(kind,payload,id,options)=>{writes.push({kind,payload:structuredClone(payload),id,key:options?.creationRequestId});if(!id&&stage!=='create')return{id:'late-property',ownerId:'me',...payload};return await wait();}}});
  const auth=t.document.getElementById('hosted-auth-form');auth.values={...hostedCredentials,email:'anna@example.hu',firstName:'Anna',phone:'+36 30 555 0197'};const submitted=auth.handlers.submit({preventDefault(){},currentTarget:auth});await settle();assert.equal(typeof release,'function');assert.equal(storedOnboarding(t).phase,stage==='create'?'saving':'uploading-photos');
  await t.click({page:'settings'});const settings=t.document.getElementById('profile-form'),name=t.document.getElementById('f-name');assert.ok(settings);name.value='Az új oldalon szerkesztett név';formInputEvent(t,name,'input');
  if(stage==='upload')reject(apiError('Későn beérkező feltöltési hiba',503));else release({id:'late-property',ownerId:'me',...data,...(stage==='attach'?{images}:{})});await submitted;await settle();
  assert.equal(t.ctx.location.hash,'#settings');assert.equal(t.document.getElementById('profile-form'),settings);assert.equal(t.document.getElementById('f-name'),name);assert.equal(name.value,'Az új oldalon szerkesztett név');assert.equal(t.document.getElementById('onboarding-save-panel'),null);assert.equal(t.document.getElementById('hosted-auth-form'),null);assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.equal(writes.filter(request=>!request.id).length,1);
  const retained=storedOnboarding(t);if(stage==='attach')assert.equal(retained,null,'An acknowledged final attachment clears its receipt without redirecting the new page');else{assert.equal(retained.phase,'uploading-photos');assert.equal(retained.savedEntityId,'late-property');assert.equal(retained.creationRequestId,draft.creationRequestId);assert.equal(retained.ownerId,'me');}if(stage==='create')assert.equal(uploads,0,'A late property acknowledgement records the ID but cannot start off-page photo uploads');
 });
});

test('registration conflict lets the same form correct its email and save its unchanged draft exactly once',async()=>{
 const data={title:'Az eredeti keresésem',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80,minArea:40};
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data));let auths=0;const saves=[];
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},connectApi:async()=>{if(++auths===1)throw apiError('Ezzel az e-mail-címmel már létezik fiók.',409);},apiOverrides:{saveEntity:async(kind,payload,id,options)=>{saves.push({kind,payload,key:options.creationRequestId});return{id:'corrected-email-search',...payload};}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={...hostedCredentials,email:'existing@example.hu',firstName:'Anna',phone:'+36 30 555 0197'};
 await form.handlers.submit({preventDefault(){},currentTarget:form});
 const error=t.document.getElementById('auth-error');assert.equal(error.getAttribute('class'),'auth-error');assert.equal(error.getAttribute('role'),'alert');assert.equal(t.document.activeElement,error);assert.match(error.textContent,/már létezik/);
 assert.equal(storedOnboarding(t).expectedEmail,undefined);assert.deepEqual(storedOnboarding(t).completedData,draft.completedData);assert.equal(storedOnboarding(t).creationRequestId,draft.creationRequestId);assert.equal(saves.length,0);assert.equal(t.document.getElementById('hosted-auth-form'),form);
 form.values.email='anna@example.hu';await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(auths,2);assert.equal(saves.length,1);assert.equal(saves[0].key,draft.creationRequestId);assert.deepEqual(saves[0].payload,draft.completedData);assert.equal(storedOnboarding(t),null);assert.equal(t.ctx.location.hash,'#searches');
});

for(const [mode,status] of [['register',400],['login',400],['login',401]])test(`a definitive ${mode} ${status} permits correcting email without replacing the draft`,async()=>{
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Változatlan keresésem',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80}));let auths=0;const saves=[];
 const t=await setup({hosted:true,hash:'#'+mode,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},connectApi:async()=>{if(++auths===1)throw apiError(mode==='login'?'Hibás e-mail-cím vagy jelszó.':'Érvénytelen regisztráció.',status);},apiOverrides:{saveEntity:async(kind,payload,id,options)=>{saves.push(options.creationRequestId);return{id:'corrected-auth-draft',...payload};}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={...hostedCredentials,email:'incorrect@example.hu',firstName:'Anna',phone:'+36 30 555 0197'};
 await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(storedOnboarding(t).expectedEmail,undefined);assert.equal(storedOnboarding(t).creationRequestId,draft.creationRequestId);
 form.values.email='anna@example.hu';await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(auths,2);assert.deepEqual(saves,[draft.creationRequestId]);assert.equal(storedOnboarding(t),null);
});

test('locally invalid registration leaves its draft unchanged and never starts authentication',async()=>{
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Még nem hitelesített keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80}));
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}}),form=t.document.getElementById('hosted-auth-form');
 for(const invalid of [{firstName:'   ',phone:'+36 30 555 0197'},{firstName:'Anna',phone:'+44 7700 900123'},{firstName:'Anna',phone:'+36 30 555 0197',accountType:'unsupported'}]){
  form.values={...hostedCredentials,email:'incorrect@example.hu',...invalid};await form.handlers.submit({preventDefault(){},currentTarget:form});
  assert.equal(t.connected.length,0);assert.deepEqual(storedOnboarding(t),draft);
 }
 form.values={...hostedCredentials,email:'anna@example.hu',firstName:'Anna',phone:'+36 30 555 0197'};await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(t.connected.length,1);assert.equal(storedOnboarding(t),null);
});

for(const navigation of ['mode','leave-and-return'])test(`late auth rejection allows an email correction after ${navigation} without overwriting the new form`,async()=>{
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Visszatérve is folytatható',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80}));let reject,auths=0;
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},connectApi:async()=>{if(++auths===1)await new Promise((resolve,rejectRequest)=>{reject=()=>rejectRequest(apiError('Ezzel az e-mail-címmel már létezik fiók.',409));});}});
 const old=t.document.getElementById('hosted-auth-form');old.values={...hostedCredentials,email:'incorrect@example.hu',firstName:'Anna',phone:'+36 30 555 0197'};const submitted=old.handlers.submit({preventDefault(){},currentTarget:old});await settle();
 if(navigation==='leave-and-return')await t.click({action:'landing'});
 await t.click({action:'auth-mode',mode:'login'});const current=t.document.getElementById('hosted-auth-form');assert.notEqual(current,old);current.values={...hostedCredentials,email:'anna@example.hu'};
 reject();await submitted;assert.equal(storedOnboarding(t).expectedEmail,undefined);assert.equal(t.document.getElementById('hosted-auth-form'),current);assert.equal(current.values.email,'anna@example.hu');assert.equal(t.document.getElementById('auth-error').textContent,'');
 await current.handlers.submit({preventDefault(){},currentTarget:current});assert.equal(auths,2);assert.equal(storedOnboarding(t),null);
});

for(const [mode,status,label] of [['register',400,'post-authentication lookup failure'],['login',503,'uncertain login response'],['register',503,'uncertain registration response']])test(`${label} leaves the draft account-neutral and permits a different email`,async()=>{
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Bármely saját fiókba menthető keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80}));let auths=0;const saves=[];
 const t=await setup({hosted:true,hash:'#'+mode,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},connectApi:async()=>{if(++auths===1)throw apiError('A hitelesítés ellenőrzése most nem sikerült.',status);},apiOverrides:{saveEntity:async(kind,payload,id,options)=>{saves.push({kind,payload,key:options.creationRequestId,ownerId:storedOnboarding(t).ownerId});return{id:'changed-auth-account',...payload};}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={...hostedCredentials,email:'original@example.hu',firstName:'Anna',phone:'+36 30 555 0197'};await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(storedOnboarding(t).expectedEmail,undefined);assert.equal(storedOnboarding(t).ownerId,undefined);assert.deepEqual(storedOnboarding(t).completedData,draft.completedData);assert.equal(saves.length,0);
 form.values.email='different@example.hu';await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(auths,2);assert.equal(t.connected[1][1],'different@example.hu');assert.equal(saves.length,1);assert.equal(saves[0].ownerId,'me');assert.equal(saves[0].key,draft.creationRequestId);assert.deepEqual(saves[0].payload,draft.completedData);assert.equal(storedOnboarding(t),null);
});

test('returning to a legacy email-pinned draft logs into the chosen account instead of restoring the abandoned email',async()=>{
 const draft={...onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Régi lapon félbehagyott keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80})),expectedEmail:'abandoned@example.hu'};const saves=[];
 const t=await setup({hosted:true,hash:'#login',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:async(kind,payload,id,options)=>{saves.push({kind,payload,key:options.creationRequestId});return{id:'resumed-neutral-draft',...payload};}}});
 assert.equal(t.document.getElementById('f-email').value,'');assert.equal(onboardingHelpers.loadDraft(t.ctx.localStorage).expectedEmail,undefined);assert.equal(saves.length,0);
 const form=t.document.getElementById('hosted-auth-form');form.values={...hostedCredentials,email:'chosen-account@example.hu'};await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(t.connected.length,1);assert.equal(t.connected[0][1],'chosen-account@example.hu');assert.equal(saves.length,1);assert.equal(saves[0].key,draft.creationRequestId);assert.deepEqual(saves[0].payload,draft.completedData);assert.equal(storedOnboarding(t),null);
});

test('an authenticated but not yet submitted draft can be saved under a newly authenticated account',async()=>{
 const draft=onboardingHelpers.bindDraft(onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Másik saját fiókhoz választott keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80})),{id:'previous-account'});const owners=[];
 const t=await setup({hosted:true,hash:'#login',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:async(kind,payload,id,options)=>{owners.push(storedOnboarding(t).ownerId);assert.equal(options.creationRequestId,draft.creationRequestId);return{id:'new-owner-search',...payload};}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={...hostedCredentials,email:'new-account@example.hu'};await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.deepEqual(owners,['me']);assert.equal(storedOnboarding(t),null);
});

test('a submitted creation receipt cannot be retried under another authenticated account',async()=>{
 const draft=onboardingHelpers.prepareDraftSave(onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Válaszra váró eredeti mentés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80})),{id:'previous-account'});let saves=0;
 const t=await setup({hosted:true,hash:'#login',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:async()=>{saves++;throw new Error('Another account must not replay a submitted creation');}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={...hostedCredentials,email:'new-account@example.hu'};await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(t.connected.length,1);assert.equal(saves,0);const retained=storedOnboarding(t);assert.equal(retained.ownerId,draft.ownerId);assert.equal(retained.phase,'saving');assert.equal(retained.creationRequestId,draft.creationRequestId);assert.deepEqual(retained.completedData,draft.completedData);assert.match(t.document.getElementById('app').innerHTML,/másik fiókhoz|mentést elkezdted|mentését másik fiókkal/);
});

test('a created property awaiting photos cannot be resumed under another authenticated account',async()=>{
 const creating=onboardingHelpers.prepareDraftSave(onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',{title:'Már létrehozott fényképes telek',type:'Telek',locationId:'city:Debrecen',price:30,area:450,images:[]})),{id:'previous-account'}),draft=onboardingHelpers.acknowledgeDraftCreation(creating,'previous-account-property');let saves=0,uploads=0;
 const t=await setup({hosted:true,hash:'#login',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},prepareStoredPropertyPhotos:async()=>{uploads++;throw new Error('Another account must not upload to this property');},apiOverrides:{saveEntity:async()=>{saves++;throw new Error('Another account must not update this property');}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={...hostedCredentials,email:'new-account@example.hu'};await form.handlers.submit({preventDefault(){},currentTarget:form});
 const retained=storedOnboarding(t);assert.equal(t.connected.length,1);assert.equal(saves,0);assert.equal(uploads,0);assert.equal(retained.phase,'uploading-photos');assert.equal(retained.ownerId,'previous-account');assert.equal(retained.savedEntityId,'previous-account-property');assert.equal(retained.creationRequestId,draft.creationRequestId);assert.match(t.document.getElementById('app').innerHTML,/másik fiókhoz|mentést elkezdted|mentését másik fiókkal/);
});

test('photo uploads and property creation wait for successful authentication after a failed attempt',async()=>{
 const data={title:'Hitelesítésre váró fényképes telek',type:'Telek',locationId:'city:Debrecen',price:30,area:450,images:[],photoCapacity:10},draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',data));let auths=0,releaseAuth;const uploads=[],saves=[];
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},connectApi:async()=>{if(++auths===1)throw apiError('Átmeneti hitelesítési hiba',503);await new Promise(resolve=>{releaseAuth=resolve;});},prepareStoredPropertyPhotos:async(scope,options)=>{uploads.push({scope,owner:options.ownerKey});assert.equal(t.getSelectedModel(),t.model);return{images:['https://photos.example.test/verified-owner.webp'],photoCapacity:10};},apiOverrides:{saveEntity:async(kind,payload,id)=>{saves.push({kind,payload,id});return{id:id||'authenticated-photos-property',...payload};}}});
 assert.equal(uploads.length,0);assert.equal(saves.length,0);
 const form=t.document.getElementById('hosted-auth-form');form.values={...hostedCredentials,email:'first@example.hu',firstName:'Anna',phone:'+36 30 555 0197'};await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(uploads.length,0);assert.equal(saves.length,0);
 form.values.email='second@example.hu';const pending=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(uploads.length,0);assert.equal(saves.length,0);assert.equal(storedOnboarding(t).ownerId,undefined);
 releaseAuth();await pending;assert.deepEqual(uploads,[{scope:draft.id,owner:'me'}]);assert.equal(saves.length,2);assert.deepEqual(saves[0].payload.images,[]);assert.equal(saves[1].id,'authenticated-photos-property');assert.deepEqual(saves[1].payload.images,['https://photos.example.test/verified-owner.webp']);assert.equal(storedOnboarding(t),null);
});

test('a successful authentication cannot save a replacement draft written by another tab while login was pending',async()=>{
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Belépés előtt lezárt keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80}));let releaseAuth,saves=0;
 const t=await setup({hosted:true,hash:'#login',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},connectApi:async()=>await new Promise(resolve=>{releaseAuth=resolve;}),apiOverrides:{saveEntity:async()=>{saves++;throw new Error('Pending authentication must not submit another tab’s draft');}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={...hostedCredentials,email:'chosen@example.hu'};const submitted=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();
 const replacement=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Másik lapon elkészített új keresés',type:'Lakás',locationIds:['city:Szeged'],maxPrice:95}));t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(replacement));releaseAuth();await submitted;
 assert.equal(t.connected.length,1);assert.equal(saves,0);assert.deepEqual(storedOnboarding(t),replacement);assert.match(t.document.getElementById('auth-error').textContent,/másik lapon megváltozott/);
});

test('a late registration conflict preserves a same-identity draft edited in another tab',async()=>{
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Eredeti keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80}));let reject;
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},connectApi:async()=>await new Promise((resolve,rejectRequest)=>{reject=()=>rejectRequest(apiError('Ezzel az e-mail-címmel már létezik fiók.',409));})});
 const form=t.document.getElementById('hosted-auth-form');form.values={...hostedCredentials,firstName:'Anna',phone:'+36 30 555 0197'};const submitted=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();
 const latest=storedOnboarding(t),updated=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.updateDraft(latest,{phase:'editing',data:{title:'Másik lapon javított keresés'}}));t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(updated));reject();await submitted;
 assert.deepEqual(storedOnboarding(t),updated);await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(t.connected.length,1);assert.match(t.document.getElementById('auth-error').textContent,/másik lapon megváltozott/);assert.deepEqual(storedOnboarding(t),updated);
});

test('a stale guest editor cannot overwrite a draft completed in another tab',async()=>{
 const draft=onboardingHelpers.createDraft('search',{title:'Eredeti piszkozat',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40,minRooms:null},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:false}});
 const t=await setup({hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}});
 const completed=onboardingHelpers.prepareDraftForAuth(draft);t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(completed));
 t.document.getElementById('f-title').value='Késői szerkesztés';t.document.getElementById('entity-form').handlers.input({});
 assert.deepEqual(JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY)),completed);
 await t.click({action:'landing'});assert.deepEqual(JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY)),completed);
});

test('an account change during draft save retains the bound receipt and hides the old-account result',async()=>{
 const data={title:'Fiókhoz kötött mentés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40,minRooms:null};
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data));
 let resolveSave,started=false;
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:async()=>{started=true;return await new Promise(resolve=>{resolveSave=resolve;});}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};
 const submitted=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(started,true);
 t.regionStorage.set('otthonra.api','different-session');resolveSave({id:'old-account-search',...data});await submitted;
 const preserved=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));assert.equal(preserved.ownerId,'me');assert.equal(preserved.creationRequestId,draft.creationRequestId);
 assert.ok(t.document.getElementById('hosted-auth-form'));assert.match(t.document.getElementById('app').innerHTML,/munkamenet időközben megváltozott/);
 assert.doesNotMatch(t.document.getElementById('modal-root').innerHTML,/old-account-search/);
});

const storedOnboarding=t=>{const raw=t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY);return raw?JSON.parse(raw):null;};
const onboardingProperty=(key='chosen-property',sourceKey=publicSourceKey('property'))=>({key,sourceKey,title:'Forrás otthon',type:'Lakás',price:66.65,area:57.6,rooms:2.5,location:'Debrecen',prefill:{type:'Lakás',price:66.65,area:57.6,rooms:2.5,locations:[getLocation('city:Debrecen')]}});
const recentSearchMarkup=t=>{const slot=t.document.getElementById('landing-recent-search-slot');return slot?.innerHTMLWasAssigned?slot.innerHTML:t.document.getElementById('app').innerHTML.match(/<div id="landing-recent-search-slot">([\s\S]*?)<\/div>/)?.[1]||'';};

test('an empty guest search remains editable without persisting or appearing as the recent search',async()=>{
 for(const entry of ['direct','landing']){
  const t=await setup({hosted:true,hash:entry==='direct'?'#onboarding':'#landing'});
  if(entry==='landing')await t.click({action:'onboarding-start',kind:'search'});
  const form=t.document.getElementById('entity-form');assert.ok(form);assert.equal(editorStep(t),0);assert.equal(storedOnboarding(t),null);
  form.handlers.click({target:t.document.getElementById('editor-next')});assert.equal(storedOnboarding(t),null,'Merely touching navigation never starts a search');
  await t.windowEvents.focus({type:'focus'});assert.equal(t.document.getElementById('entity-form'),form);
  const description=t.document.getElementById('f-description');description.value='Egyelőre csak a kívánságomat írom le.';formInputEvent(t,description,'input');
  assert.equal(storedOnboarding(t).data.description,description.value,'The first real input is saved even though the empty form had no stored draft');
  description.value='';formInputEvent(t,description,'input');assert.equal(storedOnboarding(t),null,'Clearing the final entered field removes the stored draft');
  const title=t.document.getElementById('f-title');title.value='Saját első keresésem';formInputEvent(t,title,'input');assert.equal(storedOnboarding(t).data.title,title.value);
  title.value='';formInputEvent(t,title,'input');assert.equal(storedOnboarding(t),null,'An automatically regenerated fallback title does not count as user input');
  await t.click({action:'landing'});assert.equal(recentSearchMarkup(t),'');assert.equal(storedOnboarding(t),null);
  const reloaded=await setup({hosted:true,hash:'#landing',regionStorage:t.regionStorage});assert.equal(recentSearchMarkup(reloaded),'');
 }
});

test('empty guest autosave cannot erase or resurrect a finalized or replaced search from another tab',async()=>{
 const t=await setup({hosted:true,hash:'#onboarding'}),form=t.document.getElementById('entity-form'),description=t.document.getElementById('f-description');
 assert.equal(storedOnboarding(t),null);
 const pending=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Másik lapon lezárt keresés',type:'Lakás',locationIds:['city:Szeged'],maxPrice:90,minArea:40}));
 t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(pending));
 description.value='Ez a régi űrlap már nem menthet.';form.handlers.input({target:description});
 assert.deepEqual(storedOnboarding(t),pending);await t.click({action:'landing'});assert.deepEqual(storedOnboarding(t),pending);
 await t.windowEvents.storage({type:'storage',key:onboardingHelpers.DRAFT_STORAGE_KEY});assert.match(recentSearchMarkup(t),/Másik lapon lezárt keresés/);
});

test('landing text Search keeps captured locations, opens the type topic and clears its input selection',async()=>{
 const t=await setup({hosted:true,hash:'#landing',captureTimers:true}),empty=t.document.getElementById('landing-search-form');
 empty.handlers.submit({preventDefault(){},currentTarget:empty});await settle();assert.equal(t.ctx.location.hash,'#landing');assert.equal(storedOnboarding(t),null);
 await choosePublicLocation(t,'city:Debrecen');await choosePublicLocation(t,'city:Szeged');
 const form=t.document.getElementById('landing-search-form');form.handlers.submit({preventDefault(){},currentTarget:form});await settle();
 assert.equal(t.ctx.location.hash,'#onboarding');assert.equal(editorStep(t),1);assert.deepEqual(storedOnboarding(t).data.locationIds,['city:Debrecen','city:Szeged']);
 assert.equal(t.document.getElementById('f-type').value,'','Skipping the completed location topic never invents a property type');
 assert.match(t.document.getElementById('location-chips').innerHTML,/Debrecen/);assert.match(t.document.getElementById('location-chips').innerHTML,/Szeged/);
 await t.click({action:'landing'});assert.equal(t.document.getElementById('landing-location-input').value,'');assert.equal(t.document.getElementById('landing-location-chips').innerHTML,'');
 assert.match(recentSearchMarkup(t),/Debrecen/,'The captured draft remains available separately from the cleared landing search');
});

test('restarting a location search keeps finalized authentication and uncertain-save receipts frozen',async()=>{
 const data={title:'Lezárt helyszínes keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40};
 const completed=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.updateDraft(onboardingHelpers.createDraft('search',data,{editor:{locations:[getLocation('city:Debrecen')]}}),{step:5}));
 for(const pending of [completed,onboardingHelpers.prepareDraftSave(completed,{id:'original-owner',email:'anna@example.hu'})]){
  const t=await setup({hosted:true,hash:'#landing',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(pending)}});
  t.ui.startOnboarding('search',null,[getLocation('city:Debrecen')]);
  assert.deepEqual(storedOnboarding(t),pending);assert.equal(t.document.getElementById('entity-form'),null,'A frozen pending location search cannot be reopened at the type topic');
  assert.equal(t.ctx.location.hash,pending.phase==='saving'?'#onboarding':'#register');
 }
});

async function beginNewListingDraft(t,dataset){
 // These cases isolate existing draft/receipt policy after an explicit New
 // choice. Real CTA gating is covered by responsive browser/controller tests.
 t.ui.startOnboarding(dataset.kind,dataset.source,[],{skipEntry:true});
 await settle();
}

test('a different teaser automatically replaces the previous draft with a fresh receipt and no overwrite question',async()=>{
 const existing=onboardingHelpers.createDraft('property',{title:'Korábbi ingatlan',type:'Ház'});
 const source=onboardingProperty();
 const t=await setup({hosted:true,hash:'#landing',fetchLanding:async()=>({...landingFixture(''),properties:[source]}),regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(existing)}});
 await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:'chosen-property'});
 assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.ok(t.document.getElementById('entity-form'));
 const replacement=storedOnboarding(t);assert.notEqual(replacement.id,existing.id);assert.notEqual(replacement.creationRequestId,existing.creationRequestId);assert.equal(replacement.kind,'search');assert.deepEqual(replacement.origin,{kind:'property',key:source.sourceKey});
 assert.equal(Number(t.document.getElementById('f-maxPrice').value),75);assert.equal(Number(t.document.getElementById('f-minArea').value),50);assert.equal(t.document.getElementById('f-maxArea').value,'');assert.equal(t.document.getElementById('f-minRooms').value,'2');assert.equal(t.document.getElementById('f-maxRooms').value,'');
 assert.equal(t.document.getElementById('f-maxPrice').checkValidity(),true);assert.equal(t.document.getElementById('f-minArea').checkValidity(),true);
 assert.match(t.document.getElementById('location-chips').innerHTML,/Debrecen/);assert.equal(replacement.data.sourceKey,undefined);
});

test('the same listing resumes edited fields and its step when its landing slot and public parameters change',async()=>{
 let source=onboardingProperty();
 const t=await setup({hosted:true,hash:'#landing',fetchLanding:async()=>({...landingFixture(''),properties:[source]})});
 await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:source.key});await advanceEditor(t,5);
 const title=t.document.getElementById('f-title');title.value='Saját megőrzött keresésem';title.handlers.input({target:title});t.document.getElementById('entity-form').handlers.input({target:title});
 await editorAction(t,'editor-step-button-2');const price=t.document.getElementById('f-maxPrice');price.value='123';t.document.getElementById('entity-form').handlers.input({target:price});
 await t.click({action:'landing'});const before=storedOnboarding(t);assert.equal(before.step,2);
 source={...source,key:'property-new-slot',price:199,prefill:{...source.prefill,price:199}};
 await t.click({action:'landing-retry'});await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:source.key});
 const resumed=storedOnboarding(t);assert.equal(resumed.id,before.id);assert.equal(resumed.creationRequestId,before.creationRequestId);assert.equal(editorStep(t),2);assert.equal(t.document.getElementById('f-maxPrice').value,'123');assert.equal(t.document.getElementById('f-title').value,'Saját megőrzött keresésem');assert.equal(t.document.getElementById('modal-root').innerHTML,'');
});

test('identical-looking listings have separate origins and an opposite-kind teaser also replaces without a prompt',async()=>{
 const first=onboardingProperty('first',publicSourceKey('property','a')),second=onboardingProperty('second',publicSourceKey('property','c'));
 const sellerSource={key:'search-source',sourceKey:publicSourceKey('search','a'),title:'Ugyanilyen otthont keresünk',type:'Lakás',locations:['Debrecen'],prefill:{locations:[getLocation('city:Debrecen')],type:'Lakás',minPrice:50,maxPrice:50,minArea:60,maxArea:60,minRooms:2,maxRooms:2}};
 const t=await setup({hosted:true,hash:'#landing',fetchLanding:async()=>({...landingFixture(''),properties:[first,second],searches:[sellerSource]})});
 await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:first.key});const initial=storedOnboarding(t);await t.click({action:'landing'});await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:second.key});const distinct=storedOnboarding(t);
 assert.notEqual(distinct.id,initial.id);assert.deepEqual(distinct.origin,{kind:'property',key:second.sourceKey});assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 await t.click({action:'landing'});await beginNewListingDraft(t,{action:'onboarding-start',kind:'property',source:sellerSource.key});const seller=storedOnboarding(t);
 assert.notEqual(seller.id,distinct.id);assert.equal(seller.kind,'property');assert.deepEqual(seller.origin,{kind:'search',key:sellerSource.sourceKey});assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.equal(t.document.getElementById('f-street').value,'');
});

test('the same source resumes finalized authentication and uncertain-save phases with the original receipt',async()=>{
 const source=onboardingProperty();
 const base=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Befejezett saját keresésem',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:85,minArea:45},{origin:onboardingHelpers.originFromListing('property',source.sourceKey)}));
 for(const pending of [base,onboardingHelpers.prepareDraftSave(base,{id:'original-owner',email:'anna@example.hu'})]){
  const t=await setup({hosted:true,hash:'#landing',fetchLanding:async()=>({...landingFixture(''),properties:[source]}),regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(pending)}});
  await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:source.key});const resumed=storedOnboarding(t);
  assert.equal(resumed.id,pending.id);assert.equal(resumed.phase,pending.phase);assert.equal(resumed.creationRequestId,pending.creationRequestId);assert.deepEqual(resumed.completedData,pending.completedData);assert.equal(resumed.expectedEmail,pending.expectedEmail);
  assert.equal(t.document.getElementById('entity-form'),null,'Reusing a pending source cannot reopen editing and mutate an uncertain saved payload');
  if(pending.phase==='saving')assert.match(t.document.getElementById('app').innerHTML,/onboarding-save-retry/);else{assert.equal(t.ctx.location.hash,'#register');assert.ok(t.document.getElementById('hosted-auth-form'));}
 }
});

test('changing a pending source starts a new unbound draft without carrying the old frozen request or credentials',async()=>{
 const first=onboardingProperty('first'),second=onboardingProperty('second',publicSourceKey('property','d'));
 const completed=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Régi lezárt keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:85,minArea:45},{origin:onboardingHelpers.originFromListing('property',first.sourceKey)}));
 const pending=onboardingHelpers.prepareDraftSave(completed,{id:'original-owner',email:'anna@example.hu'});
 const t=await setup({hosted:true,hash:'#landing',fetchLanding:async()=>({...landingFixture(''),properties:[first,second]}),regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(pending)}});
 await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:second.key});const replacement=storedOnboarding(t);
 assert.notEqual(replacement.id,pending.id);assert.notEqual(replacement.creationRequestId,pending.creationRequestId);assert.equal(replacement.phase,'editing');assert.equal(replacement.expectedEmail,undefined);assert.equal(replacement.ownerId,undefined);assert.equal(replacement.completedData,undefined);assert.deepEqual(replacement.origin,{kind:'property',key:second.sourceKey});assert.ok(t.document.getElementById('entity-form'));assert.equal(t.document.getElementById('modal-root').innerHTML,'');
});

test('location search reuses a search with exactly its current places regardless of order or original listing',async()=>{
 let existing=onboardingHelpers.createDraft('search',{title:'Átírt saját keresés',type:'Ház',locationIds:['city:Debrecen','city:Szeged'],maxPrice:130,minArea:60,description:'A saját részleteim'},{origin:onboardingHelpers.originFromListing('property',publicSourceKey('property','e')),editor:{locations:[getLocation('city:Debrecen'),getLocation('city:Szeged')],titleGenerated:false,completedSteps:[0,1]}});
 existing=onboardingHelpers.updateDraft(existing,{step:2});
 const t=await setup({hosted:true,hash:'#landing',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(existing)}});
 t.ui.startOnboarding('search',null,[getLocation('city:Szeged'),getLocation('city:Debrecen'),getLocation('city:Szeged')]);
 assert.equal(storedOnboarding(t).id,existing.id);assert.equal(editorStep(t),1,'A fresh location-search handoff skips the location topic even when reusing edited criteria');assert.equal(t.document.getElementById('f-title').value,existing.data.title);assert.equal(t.document.getElementById('f-description').value,existing.data.description);assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 await t.click({action:'landing'});t.ui.startOnboarding('search',null,[getLocation('city:Debrecen')]);const changed=storedOnboarding(t);
 assert.notEqual(changed.id,existing.id);assert.deepEqual(changed.data.locationIds,['city:Debrecen']);assert.equal(changed.data.maxPrice,'');assert.equal(editorStep(t),1);assert.equal(t.document.getElementById('modal-root').innerHTML,'');
});

test('location source matching follows edits to the draft rather than its initial selected set',async()=>{
 const oldPlaces=[getLocation('city:Debrecen')],currentPlaces=[getLocation('city:Szeged')];
 let existing=onboardingHelpers.createDraft('search',{title:'Új helyszínnel keresek',type:'Lakás',locationIds:currentPlaces.map(x=>x.id),maxPrice:80,minArea:40},{origin:onboardingHelpers.originFromLocations(oldPlaces),editor:{locations:currentPlaces,titleGenerated:false}});
 existing=onboardingHelpers.updateDraft(existing,{step:1});
 const t=await setup({hosted:true,hash:'#landing',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(existing)}});
 t.ui.startOnboarding('search',null,currentPlaces);assert.equal(storedOnboarding(t).id,existing.id);await t.click({action:'landing'});t.ui.startOnboarding('search',null,oldPlaces);assert.notEqual(storedOnboarding(t).id,existing.id);
});

test('recent search is below the landing picker, escapes its details and resumes the stored step by its guarded id',async()=>{
 let existing=onboardingHelpers.createDraft('search',{title:'Saját <keresés> & terv',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80,minArea:40},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:false}});
 existing=onboardingHelpers.updateDraft(existing,{step:3});
 const t=await setup({hosted:true,hash:'#landing',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(existing)}});
 const html=t.document.getElementById('app').innerHTML,markup=recentSearchMarkup(t);assert.ok(html.indexOf('id="landing-recent-search-slot"')>html.indexOf('id="landing-search-form"'));assert.match(markup,/Legutóbbi keresésed/);assert.match(markup,/Saját &lt;keresés&gt; &amp; terv/);assert.match(markup,/Debrecen/);assert.doesNotMatch(markup,/<keresés>|property-[a-f0-9]{64}/);
 await t.click({action:'onboarding-resume-draft',id:existing.id});assert.equal(editorStep(t),3);assert.equal(storedOnboarding(t).id,existing.id);
 await t.click({action:'landing'});const replacement=onboardingHelpers.createDraft('property',{title:'Másik lapon készült ingatlan'});t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(replacement));await t.click({action:'onboarding-resume-draft',id:existing.id});assert.equal(t.ctx.location.hash,'#landing');assert.equal(t.document.getElementById('entity-form'),null);assert.equal(storedOnboarding(t).id,replacement.id);
});

test('recent search fits whole place names on one line and counts only the hidden places',async()=>{
 const observers=[];class ResizeObserver{constructor(callback){this.callback=callback;observers.push(this);}observe(element){this.element=element;}disconnect(){this.disconnected=true;}}
 const locations=['city:Debrecen','city:Szeged','city:Solymár'].map(getLocation),existing=onboardingHelpers.createDraft('search',{title:'Több helyen keresek',type:'Lakás',locationIds:locations.map(item=>item.id)},{editor:{locations}});
 const t=await setup({hosted:true,hash:'#landing',ResizeObserver,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(existing)}});
 const summary=t.document.getElementById('landing-recent-search-places'),names=t.document.getElementById('landing-recent-search-place-names'),more=t.document.getElementById('landing-recent-search-place-more'),observer=observers.findLast(item=>item.element===summary);
 assert.ok(observer);summary.clientWidth=500;
 Object.defineProperty(names,'scrollWidth',{get(){return this.textContent.length*6;}});
 Object.defineProperty(names,'clientWidth',{get(){const available=summary.clientWidth-(more.hidden?0:more.textContent.length*4+4);return Math.max(0,Math.min(this.scrollWidth,available));}});
 observer.callback();assert.equal(names.textContent,'Debrecen, Szeged, Solymár');assert.equal(more.hidden,true);
 summary.clientWidth=120;observer.callback();assert.equal(names.textContent,'Debrecen');assert.equal(more.hidden,false);assert.equal(more.textContent,'+ 2 helyszín');
 assert.match(t.document.getElementById('landing-recent-search-resume').getAttribute('aria-label'),/Debrecen, Szeged, Solymár/,'The full list stays accessible');
 summary.clientWidth=500;observer.callback();assert.equal(names.textContent,'Debrecen, Szeged, Solymár');assert.equal(more.hidden,true);assert.equal(more.textContent,'');
 const newer=onboardingHelpers.createDraft('search',{title:'Egy helyszínes új keresés',locationIds:['city:Szeged']});t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(newer));await t.windowEvents.storage({type:'storage',key:onboardingHelpers.DRAFT_STORAGE_KEY});assert.equal(observer.disconnected,true,'Replacing the recent draft disposes its old width observer');
 names.textContent='old detached content';observer.callback();assert.equal(names.textContent,'old detached content','Late callbacks cannot alter a replaced summary');
 const current=t.document.getElementById('landing-recent-search-places'),currentObserver=observers.findLast(item=>item.element===current);assert.ok(currentObserver);
 await t.click({action:'onboarding-resume-draft',id:newer.id});assert.equal(currentObserver.disconnected,true,'Leaving the landing disposes the recent summary observer');
});

test('recent search follows cross-tab storage, focus and pageshow without showing property, expired or consumed drafts',async()=>{
 const t=await setup({hosted:true,hash:'#landing'});assert.equal(recentSearchMarkup(t),'');
 const existing=onboardingHelpers.createDraft('search',{title:'Másik fül keresése',type:'Lakás',locationIds:['city:Szeged']});t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(existing));await t.windowEvents.storage({type:'storage',key:onboardingHelpers.DRAFT_STORAGE_KEY});assert.match(recentSearchMarkup(t),/Másik fül keresése/);
 const other=onboardingHelpers.createDraft('property',{title:'Eladó ingatlan'});t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(other));await t.windowEvents.focus({type:'focus'});assert.equal(recentSearchMarkup(t),'');
 t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(existing));await t.windowEvents.pageshow({type:'pageshow'});assert.match(recentSearchMarkup(t),/Másik fül keresése/);
 t.regionStorage.delete(onboardingHelpers.DRAFT_STORAGE_KEY);await t.windowEvents.storage({type:'storage',key:onboardingHelpers.DRAFT_STORAGE_KEY});assert.equal(recentSearchMarkup(t),'');
 const expired=onboardingHelpers.createDraft('search',{title:'Lejárt keresés'},{now:Date.now()-8*86400000});t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(expired));await t.windowEvents.focus({type:'focus'});assert.equal(recentSearchMarkup(t),'');assert.equal(t.regionStorage.has(onboardingHelpers.DRAFT_STORAGE_KEY),false);
});


test('an uncertain save result keeps the completed payload frozen when browser navigation revisits the wizard',async()=>{
 const data={title:'Bizonytalan válaszú keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40,minRooms:null};
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data));
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:async()=>{throw Object.assign(new Error('A válasz elveszett'),{status:503});}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.doesNotMatch(t.document.getElementById('app').innerHTML,/data-action="onboarding-edit"/);
 t.ctx.location.hash='#onboarding';await t.ui.render();assert.equal(t.document.getElementById('entity-form'),null);assert.match(t.document.getElementById('app').innerHTML,/data-action="onboarding-save-retry"/);
 const preserved=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));assert.equal(preserved.phase,'saving');assert.deepEqual(preserved.completedData,data);assert.equal(preserved.creationRequestId,draft.creationRequestId);
});

test('generated draft titles follow location and type until the user supplies a title',async()=>{
 const draft=onboardingHelpers.createDraft('search',{title:'Lakás keresés',type:'Lakás',locationIds:['city:Debrecen']},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:true}});
 const t=await setup({hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}});
 const form=t.document.getElementById('entity-form'),type=t.document.getElementById('f-type'),title=t.document.getElementById('f-title');
 type.value='Ház';type.handlers.change({currentTarget:type});form.handlers.change({target:type});assert.equal(title.value,'Házat keresek – Debrecen');
 title.value='A saját címem';title.handlers.input({target:title});form.handlers.input({target:title});type.value='Lakás';type.handlers.change({currentTarget:type});form.handlers.change({target:type});
 assert.equal(title.value,'A saját címem');const saved=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));assert.equal(saved.editor.titleGenerated,false);assert.equal(saved.data.title,'A saját címem');
});

test('a stale authentication form cannot replace a newer draft from another tab',async()=>{
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Régi keresés'}));
 const newer=onboardingHelpers.createDraft('property',{title:'Másik lapon elkezdett ingatlan'});
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}});
 const form=t.document.getElementById('hosted-auth-form');t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(newer));form.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};
 await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(t.connected.length,0);assert.deepEqual(JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY)),newer);assert.match(t.document.getElementById('auth-error').textContent,/másik lapon megváltozott/);
});

test('a completed draft changed during account lookup is never replaced by its older callback',async()=>{
 const data={title:'Régi lezárt keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40,minRooms:null};
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data));
 const baseline=await createModel({getItem:()=>null,setItem:()=>{}}).getState();let resolveState,reads=0,writes=0;
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{getState:async()=>++reads===1?await new Promise(resolve=>{resolveState=resolve;}):baseline,saveEntity:async()=>{writes++;return{id:'unexpected',...data};}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};const submitted=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();
 const current=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));const updated=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.updateDraft(current,{phase:'editing',data:{title:'Másik lapon javított keresés'}}));t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(updated));resolveState(baseline);await submitted;
 assert.equal(writes,0);assert.deepEqual(JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY)),updated);
});

test('a successful old save cannot clear a newly reopened same-key editing draft',async()=>{
 const data={title:'Mentés közben javított keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40,minRooms:null};
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data));let resolveSave;
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:async()=>await new Promise(resolve=>{resolveSave=resolve;})}});
 const form=t.document.getElementById('hosted-auth-form');form.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};const submitted=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();
 const pending=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));const editing=onboardingHelpers.updateDraft(pending,{phase:'editing',data:{title:'Új, megőrzendő szerkesztés'}});t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(editing));resolveSave({id:'old-success',...data});await submitted;
 const preserved=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));assert.equal(preserved.id,editing.id);assert.equal(preserved.phase,'editing');assert.equal(preserved.creationRequestId,editing.creationRequestId);assert.equal(preserved.data.title,'Új, megőrzendő szerkesztés');assert.equal(preserved.completedData,undefined);assert.doesNotMatch(t.document.getElementById('modal-root').innerHTML,/old-success/);
});

test('an expired session during draft saving requests login and preserves the completed request for retry',async()=>{
 const data={title:'Lejárt munkamenettel mentett keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40,minRooms:null};
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data));
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:async()=>{throw Object.assign(new Error('A munkameneted lejárt.'),{status:401});}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};await form.handlers.submit({preventDefault(){},currentTarget:form});
 assert.equal(t.ctx.location.hash,'#login');assert.equal(t.disconnected.length,1);assert.ok(t.document.getElementById('hosted-auth-form'));assert.match(t.document.getElementById('app').innerHTML,/munkameneted lejárt/);
 const saved=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));assert.equal(saved.phase,'saving');assert.equal(saved.creationRequestId,draft.creationRequestId);assert.deepEqual(saved.completedData,data);
});

test('reload completion coalesces hash navigation and presents discovery only after its workspace read commits',async()=>{
 const data={title:'Újratöltés után is visszaigazolt keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40,minRooms:null};
 const initial=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data));
 const baseline=await createModel({getItem:()=>null,setItem:()=>{}}).getState();const draft=onboardingHelpers.prepareDraftSave(initial,baseline.user);
 let reads=0,resolveCommitted,writes=0,mounted;
 const pending=setup({hosted:true,authenticated:true,hash:'#register',dispatchHashChanges:true,onDocument:document=>{mounted=document;},regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{getState:async()=>{reads++;if(reads===2)return await new Promise(resolve=>{resolveCommitted=resolve;});return baseline;},saveEntity:async()=>{writes++;return{id:'reload-confirmed',...data};}}});
 await settle();assert.equal(reads,2,'Native hash navigation must share the already pending read for the saved collection');assert.doesNotMatch(mounted.getElementById('modal-root').innerHTML,/reload-confirmed/);
 resolveCommitted(baseline);const t=await pending;await settle();
 assert.equal(reads,2);assert.equal(writes,1);assert.equal(t.ctx.location.hash,'#searches');assert.equal(t.regionStorage.has(onboardingHelpers.DRAFT_STORAGE_KEY),false);
 assert.match(t.document.getElementById('modal-root').innerHTML,/data-action="discover-search" data-id="reload-confirmed"/);assert.match(t.document.getElementById('app').innerHTML,/Kereséseim/);
});


test('new guest and private forms require a chosen type and keep numeric intent blank until entered',async()=>{
 for(const kind of ['search','property']){
  for(const guest of [false,true]){
   const draft=onboardingHelpers.createDraft(kind,{}, {editor:{titleGenerated:true}});
   const t=await setup(guest?{hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}}:{});
   if(!guest)t.ui.openEditor(kind);
   const type=t.document.getElementById('f-type'),title=t.document.getElementById('f-title');
   assert.equal(type.value,'');assert.equal(type.type,'hidden');assert.equal(type.tagName,'INPUT');assert.doesNotMatch(t.document.html,/<select[^>]*id="f-type"/);
   for(const value of ['Lakás','Ház','Telek','Üzlethelyiség'])assert.equal(propertyTypeCard(t,value).getAttribute('aria-pressed'),'false');
   assert.equal(title.parentElement.id,'editor-step-5','The optional name belongs to the final topic');assert.equal(title.required,false);
   for(const name of kind==='property'?['price','area','wholeRooms','halfRooms']:['minPrice','maxPrice','minArea','maxArea','minRooms','maxRooms'])assert.equal(t.document.getElementById('f-'+name).value,'',`${guest?'guest':'private'} ${kind} ${name}`);
   if(kind==='property')assert.equal(t.document.getElementById('f-halfRooms').required,false,'An absent half-room count must not force a meaningless zero entry');
  }
 }
});

test('new private search gets a short final name and clearing a customized name restores an automatic title',async()=>{
 const t=await setup();t.ui.openEditor('search');await chooseLocation(t,'city:Debrecen');
 const type=t.document.getElementById('f-type');type.value='Lakás';type.handlers.change({target:type});
 const price=t.document.getElementById('f-maxPrice'),area=t.document.getElementById('f-minArea');price.value='80';area.value='50';
 await advanceEditor(t,5);const title=t.document.getElementById('f-title');assert.match(title.value,/Lakás/);assert.match(title.value,/Debrecen/);assert.match(title.value,/80/);assert.ok(title.value.length<=70);
 title.value='Egyéni név';title.handlers.input({target:title});await editorAction(t,'editor-step-button-2');price.value='95';price.handlers.input({target:price});await editorAction(t,'editor-step-button-5');assert.equal(title.value,'Egyéni név');
 title.value='';title.handlers.input({target:title});submitEditor(t);await settle();
 const created=t.model.getState().searches.find(item=>!['own-s1','own-s2'].includes(item.id)&&item.ownerId==='me');assert.ok(created);assert.match(created.title,/95/);assert.match(created.title,/Debrecen/);assert.ok(created.title.length<=70);
});

test('blank half rooms serializes as zero without pre-filling that control',async()=>{
 const t=await setup();t.ui.openEditor('property');await chooseLocation(t,'city:Debrecen');
 const values={type:'Lakás',street:testStreetName(t),houseNumber:'12',price:'65',area:'60',wholeRooms:'2',halfRooms:'',condition:'Jó',floor:'0',buildingFloors:'3',title:'Két egész szoba'};
 assert.equal(t.document.getElementById('f-halfRooms').value,'');await submitEntity(t,values);await settle();
 const created=t.model.getState().properties.find(item=>item.title==='Két egész szoba');assert.ok(created);assert.equal(created.wholeRooms,2);assert.equal(created.halfRooms,0);assert.equal(created.rooms,2);
});

async function finishReplacementSearch(t,source,title){
 await t.click({action:'landing'});await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:source.key});
 const replacement=storedOnboarding(t);await advanceEditor(t,5);
 const name=t.document.getElementById('f-title');name.value=title;name.handlers.input({target:name});t.document.getElementById('entity-form').handlers.input({target:name});
 await submitEditor(t);await settle();assert.equal(t.ctx.location.hash,'#searches','The current signed-in replacement must complete while the abandoned request is pending');assert.equal(t.document.getElementById('hosted-auth-form'),null);
 return replacement;
}

test('an abandoned POST response cannot block, clear or navigate over a completed replacement draft',async()=>{
 for(const outcome of ['success','failure']){
  const first=onboardingProperty('first'),second=onboardingProperty('second',publicSourceKey('property','f'));
  const data={title:'Régi, lecserélt keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:85,minArea:45};
  const initial=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data,{origin:onboardingHelpers.originFromListing('property',first.sourceKey)}));
  let resolveOld,rejectOld;const writes=[];
  const t=await setup({hosted:true,hash:'#register',fetchLanding:async()=>({...landingFixture(''),properties:[first,second]}),regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(initial)},apiOverrides:{saveEntity:async(kind,payload,id,options)=>{
   writes.push(options.creationRequestId);if(options.creationRequestId===initial.creationRequestId)return await new Promise((resolve,reject)=>{resolveOld=resolve;rejectOld=reject;});return{id:'new-source-saved',...payload};
  }}});
  const form=t.document.getElementById('hosted-auth-form');form.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};const submitted=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(typeof resolveOld,'function');
  const replacement=await finishReplacementSearch(t,second,'Az új forráshoz mentett keresésem');
  assert.notEqual(replacement.id,initial.id);assert.deepEqual(writes,[initial.creationRequestId,replacement.creationRequestId]);assert.equal(storedOnboarding(t),null);assert.equal(t.ctx.location.hash,'#searches');
  const app=t.document.getElementById('app').innerHTML,confirmation=t.document.getElementById('modal-root').innerHTML;assert.match(confirmation,/Az új forráshoz mentett keresésem/);
  if(outcome==='success')resolveOld({id:'abandoned-source-saved',...data});else rejectOld(Object.assign(new Error('A korábbi mentés hibája'),{status:503}));await submitted;await settle();
  assert.equal(storedOnboarding(t),null);assert.equal(t.ctx.location.hash,'#searches');assert.equal(t.document.getElementById('app').innerHTML,app);assert.equal(t.document.getElementById('modal-root').innerHTML,confirmation);assert.deepEqual(writes,[initial.creationRequestId,replacement.creationRequestId]);
 }
});

test('an abandoned account lookup cannot create or disturb the replacement saved before its result arrives',async()=>{
 const first=onboardingProperty('first'),second=onboardingProperty('second',publicSourceKey('property','d'));
 const data={title:'Lecserélt, még be sem küldött keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:85,minArea:45};
 const initial=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data,{origin:onboardingHelpers.originFromListing('property',first.sourceKey)}));
 const baseline=await createModel({getItem:()=>null,setItem:()=>{}}).getState();let reads=0,resolveOld;const writes=[];
 const t=await setup({hosted:true,hash:'#register',fetchLanding:async()=>({...landingFixture(''),properties:[first,second]}),regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(initial)},apiOverrides:{getState:async()=>++reads===1?await new Promise(resolve=>{resolveOld=resolve;}):baseline,saveEntity:async(kind,payload,id,options)=>{writes.push(options.creationRequestId);return{id:'replacement-after-lookup',...payload};}}});
 const form=t.document.getElementById('hosted-auth-form');form.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};const submitted=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(typeof resolveOld,'function');
 const replacement=await finishReplacementSearch(t,second,'Mentés a gyorsabb új kereséshez');assert.deepEqual(writes,[replacement.creationRequestId]);assert.equal(storedOnboarding(t),null);const confirmation=t.document.getElementById('modal-root').innerHTML;assert.match(confirmation,/Mentés a gyorsabb új kereséshez/);
 resolveOld(baseline);await submitted;await settle();assert.deepEqual(writes,[replacement.creationRequestId]);assert.equal(storedOnboarding(t),null);assert.equal(t.ctx.location.hash,'#searches');assert.equal(t.document.getElementById('modal-root').innerHTML,confirmation);
});

test('an abandoned save completion cannot unlock a replacement account check or save that is still pending',async()=>{
 for(const stage of ['account-check','save'])for(const outcome of ['success','failure']){
  const first=onboardingProperty('first'),second=onboardingProperty('second',publicSourceKey('property','9'));
  const data={title:'Lecserélt, késleltetett régi mentés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:85,minArea:45};
  const initial=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data,{origin:onboardingHelpers.originFromListing('property',first.sourceKey)}));
  let resolveOld,rejectOld,releaseAccount,resolveNew,holdAccount=false,accountChecks=0,authCount=0;const writes=[],baseline=createModel({getItem:()=>null,setItem(){}}).getState();
  const t=await setup({hosted:true,hash:'#register',fetchLanding:async()=>({...landingFixture(''),properties:[first,second]}),regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(initial)},connectApi:async()=>{authCount++;},apiOverrides:{getState:async()=>{if(holdAccount){accountChecks++;return await new Promise(resolve=>{releaseAccount=()=>{holdAccount=false;resolve(baseline);};});}return baseline;},saveEntity:async(kind,payload,id,options)=>{
   writes.push(options.creationRequestId);if(options.creationRequestId===initial.creationRequestId)return await new Promise((resolve,reject)=>{resolveOld=resolve;rejectOld=reject;});return await new Promise(resolve=>{resolveNew=()=>resolve({id:'current-pending-source-saved',...payload});});
  }}});
  const oldForm=t.document.getElementById('hosted-auth-form');oldForm.values={firstName:'Anna',lastName:'Nagy',phone:'+36 30 555 0197',email:'anna@example.hu',password:'secret-password-123',accountType:'private'};const oldSubmitted=oldForm.handlers.submit({preventDefault(){},currentTarget:oldForm});await settle();assert.equal(typeof resolveOld,'function');
  await t.click({action:'landing'});await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:second.key});const replacement=storedOnboarding(t);await advanceEditor(t,5);holdAccount=stage==='account-check';const newForm=t.document.getElementById('entity-form'),newSubmitted=submitEditor(t);await settle();
  if(stage==='account-check')assert.equal(typeof releaseAccount,'function');else assert.equal(typeof resolveNew,'function');
  if(outcome==='success')resolveOld({id:'obsolete-success',...data});else rejectOld(Object.assign(new Error('obsolete request failed'),{status:503}));await oldSubmitted;await settle();
  assert.equal(storedOnboarding(t).id,replacement.id);assert.equal(authCount,1,'A signed-in replacement never authenticates again');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/obsolete request failed|obsolete-success/);
  if(stage==='account-check'){await newForm.handlers.submit({preventDefault(){},currentTarget:newForm});assert.equal(accountChecks,1,'An old callback cannot release the replacement account-check guard');releaseAccount();await settle();assert.equal(typeof resolveNew,'function');}
  await t.click({action:'onboarding-save-retry'});assert.deepEqual(writes,[initial.creationRequestId,replacement.creationRequestId],'An old finally block cannot release the replacement save marker or cause another POST');
  resolveNew();await newSubmitted;await settle();assert.equal(storedOnboarding(t),null);assert.equal(t.ctx.location.hash,'#searches');assert.match(t.document.getElementById('modal-root').innerHTML,/current-pending-source-saved/);assert.deepEqual(writes,[initial.creationRequestId,replacement.creationRequestId]);
 }
});

test('workspace performance loads credit and interest history only on their own screens without caching balances',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState(),calls=[],outgoingReads=[];let balance=baseline.credits;
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{userId:baseline.user.id,getState:async(options={})=>{
  calls.push(options);return {...baseline,credits:balance,ledger:options.includeLedger===false?[]:baseline.ledger,ledgerLoaded:options.includeLedger!==false,decisions:options.includeDecisions===false?[]:baseline.decisions,decisionsLoaded:options.includeDecisions!==false};
 },outgoingRequests:async options=>{outgoingReads.push(options);return local.outgoingRequests(options);}}});
 assert.equal(calls.at(-1).includeLedger,false);assert.equal(calls.at(-1).includeDecisions,false);
 balance=17;await t.click({page:'properties'});assert.equal(t.ui.getModelState().credits,17);assert.equal(calls.at(-1).includeLedger,false);assert.equal(calls.at(-1).includeDecisions,false);
 await t.click({page:'credits'});assert.equal(calls.at(-1).includeLedger,true);assert.equal(calls.at(-1).includeDecisions,false);assert.equal(t.ui.getModelState().ledger.length,baseline.ledger.length);
 await t.click({page:'discover'});await t.click({action:'tab',tab:'liked'});assert.equal(t.ctx.location.hash,'#outgoing');assert.equal(calls.at(-1).includeLedger,false);assert.equal(calls.at(-1).includeDecisions,false);assert.equal(t.ui.getModelState().decisions.length,0);assert.equal(outgoingReads.length,1,'Outgoing requests load their bounded page instead of the full decision history');
});

test('workspace performance labels intentionally omitted credit history while the fresh credit screen is loading',async()=>{
 const baseline=createModel({getItem:()=>null,setItem:()=>{}}).getState();let release;
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:async(options={})=>{
  if(options.includeLedger===true)return await new Promise(resolve=>{release=()=>resolve({...baseline,ledgerLoaded:true,decisionsLoaded:false});});
  return {...baseline,ledger:[],ledgerLoaded:false,decisions:[],decisionsLoaded:false};
 }}});
 const opening=t.click({page:'credits'});await settle();
 assert.match(t.document.getElementById('app').innerHTML,/Kreditmozgások betöltése/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Még nincs kreditmozgás/);
 release();await opening;assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Kreditmozgások betöltése/);assert.equal(t.ui.getModelState().ledger.length,baseline.ledger.length);
});

test('workspace performance starts known-account conversations alongside state instead of waiting for owned profiles',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState(),calls=[];let blocked=false,release;
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{userId:baseline.user.id,getState:async()=>{
  calls.push('state');if(blocked)return await new Promise(resolve=>{release=()=>resolve(baseline);});return baseline;
 },matches:async(options={})=>{assert.equal(options.activeOnly,true);calls.push('matches');return local.matches(options);}}});
 calls.length=0;blocked=true;const opening=t.click({page:'matches'});await settle();
 assert.deepEqual(calls,['state','matches'],'The active-profile conversation request starts before the owned-profile response finishes');
 release();await opening;assert.equal(t.ctx.location.hash,'#matches');assert.equal(t.ui.getModelState().user.id,baseline.user.id);
});

test('workspace performance still verifies a cold account before mapping matched private search bounds',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState(),calls=[];let release;
 const opening=setup({hosted:true,authenticated:true,hash:'#matches',apiOverrides:{getState:async()=>{calls.push('state');return await new Promise(resolve=>{release=()=>resolve(baseline);});},matches:async()=>{calls.push('matches');return local.matches();}}});
 await settle();assert.deepEqual(calls,['state']);release();const t=await opening;
 assert.deepEqual(calls,['state','matches']);assert.equal(t.ui.getModelState().user.id,baseline.user.id);
});

test('workspace performance starts notification reads with the account state and retains cancellation fencing',async()=>{
 const baseline=createModel({getItem:()=>null,setItem:()=>{}}).getState(),calls=[];let release;
 const opening=setup({hosted:true,authenticated:true,hash:'#notifications',apiOverrides:{getState:async()=>{calls.push('state');return await new Promise(resolve=>{release=()=>resolve(baseline);});},notifications:async()=>{calls.push('notifications');return{items:[],total:0,unreadCount:0,newCount:0,visitedAt:null,visitThrough:'2026-11-27T12:00:00Z',offset:0,limit:50,hasMore:false};},markNotificationsVisited:async()=>({newCount:0,visitedAt:'2026-11-27T12:00:00Z'})}});
 await settle();assert.deepEqual(calls,['state','notifications']);release();const t=await opening;await settle();assert.equal(t.ctx.location.hash,'#notifications');assert.ok(t.document.getElementById('notifications-list'));
});

// A suspended foreground read must not make a navigation click look ignored.
test('cached workspace navigation responds before a resumed account read completes',async()=>{
 const baseline=await createModel({getItem:()=>null,setItem:()=>{}}).getState();let delayed=false,release;
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>delayed?await new Promise(resolve=>{release=()=>resolve(baseline);}):baseline}});
 delayed=true;const navigation=t.click({page:'settings'});await settle();
 try{
  assert.ok(t.document.getElementById('profile-form'),'The selected settings screen must appear immediately from the same-account snapshot, before a slow resumed GET returns');
  assert.match(t.document.getElementById('app').innerHTML,/Beállítások/);
 }finally{release?.();await navigation;}
});

test('nonmutual discovery interest names the recipient in one floating confirmation and animates the replacement',async()=>{
 let decisions=0,reads=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',captureTimers:true,apiOverrides:{getState:async()=>{reads++;return createModel({getItem:()=>null,setItem:()=>{}}).getState();},decide:async()=>{decisions++;return{recorded:true,match:null,matchId:null,charged:0,feedbackPrompt:null};}}});
 const first=t.ui.getRecommendations()[0];first.ownerFirstName='Boglárka';const initialReads=reads;
 assert.equal(t.document.getElementById('candidate').classList.contains('discovery-card-arriving'),false,'Initial loads and refreshes do not animate as a decision');
 await t.click({action:'like'});
 const notice=t.document.getElementById('discovery-interest-feedback');assert.ok(notice);assert.equal(notice.getAttribute('role'),'status');assert.equal(notice.getAttribute('aria-live'),'polite');
 assert.match(notice.innerHTML,/Elküldtük a kapcsolatfelvételi kérelmedet <strong>Boglárka<\/strong> számára\. Most rajta a sor, hogy reagáljon\./);
 assert.notEqual(t.document.getElementById('toast').textContent,interestHelpers.INTEREST_SENT_MESSAGE,'No duplicate bottom success message');
 assert.equal(t.document.getElementById('candidate').classList.contains('discovery-card-arriving'),true);assert.notEqual(t.ui.getRecommendations()[0].id,first.id);assert.equal(decisions,1);assert.equal(reads,initialReads,'Receipt feedback does not reload the account');
 const timer=t.timers.find(timer=>timer.delay===5000);assert.ok(timer,'The confirmation removes itself without waiting for animation events');timer.callback();assert.equal(t.document.getElementById('discovery-interest-feedback'),null);
});

test('discovery confirmation timers and page/session changes cannot leave a stale recipient visible',async()=>{
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',captureTimers:true,apiOverrides:{decide:async()=>({recorded:true,match:null,matchId:null,charged:0,feedbackPrompt:null})}});
 t.ui.getRecommendations()[0].ownerFirstName='Eszter';await t.click({action:'like'});const oldTimer=t.timers.find(timer=>timer.delay===5000);assert.ok(oldTimer);
 t.ui.getRecommendations()[0].ownerFirstName='Áron';await t.click({action:'like'});const latest=t.document.getElementById('discovery-interest-feedback');assert.match(latest.innerHTML,/<strong>Áron<\/strong>/);
 oldTimer.callback();assert.equal(t.document.getElementById('discovery-interest-feedback'),latest,'An old timer never clears a newer acknowledgement');
 await t.click({page:'settings'});assert.equal(t.document.getElementById('discovery-interest-feedback'),null,'Navigation retires the floating message');
 await t.click({page:'discover'});await t.click({action:'like'});assert.ok(t.document.getElementById('discovery-interest-feedback'));emitVisibility(t,'hidden');assert.equal(t.document.getElementById('discovery-interest-feedback'),null,'A hidden tab does not replay an old success on return');
});

test('an acknowledged decision releases local wizard controls without starting an unrelated slow read refresh',async()=>{
 const baseline=await createModel({getItem:()=>null,setItem:()=>{}}).getState();let paused=false;const releases=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>paused?await new Promise(resolve=>{releases.push(()=>resolve(baseline));}):baseline}});
 const decide=t.model.decide;t.model.decide=async(...args)=>{const value=await decide(...args);paused=true;return value;};
 const pending=t.click({action:'pass'});let nextWrite=Promise.resolve();await settle();assert.equal(releases.length,0,'The write acknowledgement advances cached discovery without starting an unrelated account read');
 try{
  t.ui.openEditor('search');await chooseLocation(t,'city:Debrecen');const type=t.document.getElementById('f-type');type.value='Lakás';type.handlers.change({target:type,currentTarget:type});
  await editorAction(t,'editor-next');assert.equal(editorStep(t),1,'A local Next action must remain usable after the write is acknowledged, even while refreshed data is pending');
  let topups=0;const topup=t.model.buyDemoCredits;t.model.buyDemoCredits=async(...args)=>{topups++;return topup(...args);};nextWrite=t.click({action:'confirm-test-credits',amount:'100'});await settle();assert.equal(topups,1,'The acknowledged decision must also release the write guard before its unrelated read refresh returns');
 }finally{paused=false;for(const release of releases)release();await Promise.all([pending,nextWrite]);}
});

function emitVisibility(t,state){t.document.visibilityState=state;t.document.hidden=state==='hidden';return t.document.handlers.visibilitychange?.({type:'visibilitychange',target:t.document});}
function foregroundBurst(t){emitVisibility(t,'visible');return [t.windowEvents.focus?.({type:'focus'}),t.windowEvents.pageshow?.({type:'pageshow',persisted:true})].filter(value=>value?.then);}

test('a foreground lifecycle burst never releases an unacknowledged decision for another POST',async()=>{
 let writes=0,resolveWrite;
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{decide:async()=>{writes++;return await new Promise(resolve=>{resolveWrite=resolve;});}}});
 const first=t.click({action:'like'});await settle();assert.equal(writes,1);
 emitVisibility(t,'hidden');t.windowEvents.pagehide?.({type:'pagehide',persisted:true});const foreground=foregroundBurst(t);await settle();
 await t.click({action:'like'});await t.click({action:'pass'});assert.equal(writes,1,'Returning to a tab must not clear the mutation guard while its POST is still unresolved');
 t.ui.openEditor('search');await chooseLocation(t,'city:Debrecen');const type=t.document.getElementById('f-type');type.value='Lakás';type.handlers.change({target:type,currentTarget:type});
 const form=t.document.getElementById('entity-form');await editorAction(t,'editor-next');assert.equal(editorStep(t),1,'Local editing must remain available even while a different write is still pending');await editorAction(t,'editor-back');assert.equal(editorStep(t),0);
 resolveWrite({match:null,charged:0,feedbackPrompt:null});await first;await Promise.all(foreground);await settle();assert.equal(writes,1,'Foreground handling must never replay a write automatically');assert.equal(t.document.getElementById('entity-form'),form,'A late decision acknowledgement cannot close a newly opened unrelated wizard');
});

test('foreground revalidation clears an old-account private snapshot before waiting for the new account',async()=>{
 const baseline=await createModel({getItem:()=>null,setItem:()=>{}}).getState();let paused=false,current=baseline;const releases=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',regionStorage:{'otthonra.api':'session-anna'},apiOverrides:{getState:async()=>paused?await new Promise(resolve=>{releases.push(resolve);}):current}});
 assert.ok(t.document.getElementById('profile-form'));assert.match(t.document.getElementById('app').innerHTML,/anna@example.hu/);
 emitVisibility(t,'hidden');paused=true;current={...baseline,user:{...baseline.user,id:'other-account',name:'Másik Fiók',email:'other@example.hu'},properties:[],searches:[],active:null};t.regionStorage.set('otthonra.api','session-other');const foreground=foregroundBurst(t);await settle();
 try{
  assert.doesNotMatch(t.document.getElementById('app').innerHTML,/anna@example.hu|Nagy Anna/,'A session change on another tab must remove the previous user before a potentially slow new account read');
 }finally{
  paused=false;for(const release of releases)release(current);await Promise.all(foreground);await settle();
 }
});

function inputEvent(t,input){const event={type:'input',target:input,currentTarget:input};for(let node=input;node;node=node.parentElement)node.handlers.input?.(event);t.document.handlers.input?.(event);}

test('late foreground reads preserve the mounted form and text entered before the response',async()=>{
 const baseline=await createModel({getItem:()=>null,setItem:()=>{}}).getState();let paused=false;const releases=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>paused?await new Promise(resolve=>{releases.push(resolve);}):baseline}});
 paused=true;const navigation=t.click({page:'settings'});await settle();
 const form=t.document.getElementById('profile-form'),name=t.document.getElementById('f-name');
 try{
  assert.ok(form,'Cached navigation must make the form available before background reads');
  name.value='Még el nem mentett saját név';name.focus();inputEvent(t,name);
  emitVisibility(t,'hidden');const foreground=foregroundBurst(t);await settle();
  paused=false;for(const release of releases)release(baseline);await navigation;await Promise.all(foreground);await settle();
  assert.equal(t.document.getElementById('profile-form'),form,'A foreground revalidation must retain the interactive form node');assert.equal(t.document.getElementById('f-name'),name);assert.equal(name.value,'Még el nem mentett saját név');
 }finally{paused=false;for(const release of releases)release(baseline);await navigation;}
});

test('profile save captures its form before awaiting and preserves newer edits after its acknowledgement',async()=>{
 const baseline=await createModel({getItem:()=>null,setItem:()=>{}}).getState();let current=baseline,release;const writes=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:async()=>current,updateProfile:async data=>{writes.push(data);return await new Promise(resolve=>{release=()=>{current={...baseline,user:{...baseline.user,...data}};resolve(current.user);};});}}});
 const form=t.document.getElementById('profile-form'),name=t.document.getElementById('f-name');name.value='Első, beküldött név';inputEvent(t,name);
 const event={preventDefault(){},currentTarget:form};form.handlers.submit(event);event.currentTarget=null;await settle();assert.equal(typeof release,'function');assert.equal(writes[0].firstName,'Első, beküldött név');
 name.value='Közben tovább szerkesztett név';inputEvent(t,name);release();await settle();
 assert.equal(t.document.getElementById('profile-form'),form);assert.equal(name.value,'Közben tovább szerkesztett név');assert.equal(form.dataset.unsaved,'true','Acknowledging the submitted snapshot must not mark a newer edit as already saved');assert.match(t.document.getElementById('toast').textContent,/profiladataidat elmentettük/);
});

test('a cancelled earlier page read cannot replace the newer navigation when its transport answers late',async()=>{
 const baseline=await createModel({getItem:()=>null,setItem:()=>{}}).getState();let delayNext=false,release;const receivedSignals=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async options=>{receivedSignals.push(options?.signal);if(delayNext){delayNext=false;return await new Promise(resolve=>{release=()=>resolve(baseline);});}return baseline;}}});
 delayNext=true;const older=t.click({page:'settings'});await settle();assert.ok(t.document.getElementById('profile-form'));
 const signal=receivedSignals.at(-1);await t.click({page:'properties'});assert.equal(t.ctx.location.hash,'#properties');assert.equal(t.document.getElementById('profile-form'),null);assert.equal(signal.aborted,true,'Changing pages must cancel the retired view read');
 release();await older;await settle();assert.equal(t.ctx.location.hash,'#properties');assert.equal(t.document.getElementById('profile-form'),null);assert.match(t.document.getElementById('app').innerHTML,/Saját ingatlanok/);
});

test('legacy liked navigation opens outgoing history without accepted requests already listed in matches',async()=>{
 const t=await setup();const match=t.model.matches()[0];assert.ok(match);
 await t.click({action:'tab',tab:'liked'});
 const html=t.document.getElementById('app').innerHTML;assert.equal(t.ctx.location.hash,'#outgoing');assert.match(html,/Akiknek kapcsolatfelvételi kérelmet küldtél/);assert.match(html,/id="outgoing-sort"/);assert.doesNotMatch(html,new RegExp('class="[^"]*outgoing-card[^"]*"[^>]*data-id="'+match.property.id+'"'));assert.doesNotMatch(html,/Kölcsönös az érdeklődés/);
});

test('stale discovery details cannot navigate an old candidate and fresh detail actions target the newly verified candidate',async()=>{
 const base=createModel({getItem:()=>null,setItem:()=>{}}),baseline=base.getState(),candidates=base.feed();assert.ok(candidates.length>1);let paused=false,refreshed=false;const releases=[],decisions=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>paused?await new Promise(resolve=>{releases.push(()=>resolve(baseline));}):baseline,recommendations:async()=>({items:[candidates[refreshed?1:0]],stage:'exact',active:baseline.active}),decide:async(item,liked)=>{decisions.push({id:item.id,liked});return{match:null,charged:0,feedbackPrompt:null};}}});
 paused=true;emitVisibility(t,'hidden');const foreground=foregroundBurst(t);await settle();
 try{
  await t.click({action:'details'});assert.equal(t.ctx.location.hash,'#discover','A stale cached card cannot open outdated detail actions');assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.deepEqual(decisions,[]);
 }finally{paused=false;refreshed=true;for(const release of releases)release();await Promise.all(foreground);await settle();}
 await t.click({action:'details'});await settle();assert.match(t.document.getElementById('app').innerHTML,new RegExp(candidates[1].title.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));await t.click({action:'public-listing-decision',liked:'false'});await settle();assert.deepEqual(decisions,[{id:candidates[1].id,liked:false}]);assert.equal(t.ctx.location.hash,'#discover');
});

test('a focus-only resume retires an aged read once even when the operating system sent no hidden event',async()=>{
 let clock=Date.now();class ResumeDate extends Date{static now(){return clock;}}
 const baseline=await createModel({getItem:()=>null,setItem:()=>{}}).getState();let reads=0,releaseOld,releaseFresh;const signals=[];
 const t=await setup({Date:ResumeDate,hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async options=>{reads++;signals.push(options?.signal);if(reads===2)return await new Promise(resolve=>{releaseOld=resolve;});if(reads===3)return await new Promise(resolve=>{releaseFresh=resolve;});return baseline;}}});
 const older=t.click({page:'settings'});await settle();assert.equal(reads,2);const oldSignal=signals.at(-1);
 clock+=60000;const resumed=[t.windowEvents.focus({type:'focus'}),t.windowEvents.pageshow({type:'pageshow',persisted:true})];await settle();
 try{
  assert.equal(reads,3,'Focus and pageshow must share one fresh read instead of reusing the aged request');assert.equal(oldSignal.aborted,true);assert.equal(t.document.hidden,false,'No hidden/visibility event was involved in this reproduction');
  releaseFresh({...baseline,user:{...baseline.user,name:'Frissen ellenőrzött név'}});await Promise.all(resumed);await settle();assert.equal(t.ui.getModelState().user.name,'Frissen ellenőrzött név');
 }finally{releaseFresh?.(baseline);releaseOld?.({...baseline,user:{...baseline.user,name:'Elavult, késői név'}});await older;await Promise.all(resumed);await settle();}
 assert.equal(t.ui.getModelState().user.name,'Frissen ellenőrzött név','The old read cannot overwrite the fresh response when it finally arrives');
});

test('queued impression writes and old impression errors cannot cross a raw session-token change',async()=>{
 for(const stage of ['queued','inflight']){
  const observers=[];class Observer{constructor(callback){this.callback=callback;observers.push(this);}observe(){}disconnect(){}}
  let calls=0,rejectOld;
  const t=await setup({hosted:true,authenticated:true,hash:'#discover',regionStorage:{'otthonra.api':'session-a'},IntersectionObserver:Observer,apiOverrides:{recordImpression:async()=>{calls++;if(stage==='inflight')return await new Promise((_resolve,reject)=>{rejectOld=reject;});return{recorded:true};}}});
  observers.at(-1).callback([{isIntersecting:true,intersectionRatio:1}]);
  if(stage==='inflight'){await settle();assert.equal(calls,1);}
  t.regionStorage.set('otthonra.api','session-b');
  if(stage==='inflight')rejectOld(Object.assign(new Error('An old impression session expired'),{status:401}));
  await settle();assert.equal(calls,stage==='queued'?0:1,'A queued old impression must recheck credentials before its POST starts');assert.equal(t.regionStorage.get('otthonra.api'),'session-b');assert.equal(t.disconnected.length,0,'An old impression 401 must not log the newer session out');assert.equal(t.document.getElementById('hosted-auth-form'),null);
 }
});

test('public map clicks toggle the exact selected quarter and hand off only the remaining locations',async()=>{
 const t=await setup({hosted:true,hash:'#map-search',mockMaps:true});await settle();
 const venkert=debrecenQuarter('Vénkert'),sestakert=debrecenQuarter('Sestakert'),map=activeMap(t,'landing-location-map');
 assert.equal(map.select(venkert.id),true);assert.equal(map.select(sestakert.id),true);
 assert.deepEqual(map.ids,[venkert.id,sestakert.id]);
 assert.equal(map.select(venkert.id),true,'A second map click must remove the same selected quarter');
 assert.deepEqual(map.ids,[sestakert.id]);
 const chips=t.document.getElementById('landing-location-chips').innerHTML;
 assert.doesNotMatch(chips,/Vénkert/);assert.match(chips,/Sestakert/);
 const form=t.document.getElementById('landing-search-form');form.handlers.submit({preventDefault(){},currentTarget:form});await settle();
 const draft=storedOnboarding(t);assert.deepEqual(draft.data.locationIds,[sestakert.id]);assert.equal(editorStep(t),1,'Map Search proceeds straight to property type');
 assert.equal(map.disposed,true,'The old map is cleaned up when the draft editor opens');
});

test('owned search map addition narrows a city and toggling off preserves every other selected place',async()=>{
 const t=await setup({mockMaps:true});t.ui.openEditor('search');await settle();
 await chooseLocation(t,'city:Debrecen');await chooseLocation(t,'city:Solymár');
 const venkert=debrecenQuarter('Vénkert'),map=activeMap(t,'search-location-map');
 assert.equal(map.select(venkert.id),true);assert.deepEqual(map.ids,['city:Solymár',venkert.id]);
 assert.equal(map.select(venkert.id),true);assert.deepEqual(map.ids,['city:Solymár']);
 await chooseLocation(t,'city:Debrecen');assert.equal(map.select(venkert.id),true);
 await chooseLocation(t,'city:Debrecen');assert.deepEqual(map.ids,['city:Solymár',venkert.id,'city:Debrecen']);
 assert.equal(map.select(venkert.id),true);assert.deepEqual(map.ids,['city:Solymár','city:Debrecen'],'Removing a selected quarter must not silently remove a separately selected city');
 await submitEntity(t,searchValues('Térképes kijelölés visszavonása'));await settle();
 const saved=t.model.getState().searches.find(item=>item.title==='Térképes kijelölés visszavonása');
 assert.deepEqual([...saved.locationIds],['city:Solymár','city:Debrecen']);
});

test('guest search map removal persists to its draft and does not restore the removed quarter on reload',async()=>{
 const t=await setup({hosted:true,hash:'#landing',mockMaps:true});
 t.ui.startOnboarding('search',null,[getLocation('city:Solymár')]);await settle();
 const venkert=debrecenQuarter('Vénkert'),map=activeMap(t,'search-location-map');
 assert.equal(map.select(venkert.id),true);assert.ok(storedOnboarding(t).data.locationIds.includes(venkert.id));
 assert.equal(map.select(venkert.id),true);assert.deepEqual(storedOnboarding(t).data.locationIds,['city:Solymár']);
 const saved=JSON.parse(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY));
 const reloaded=await setup({hosted:true,hash:'#onboarding',mockMaps:true,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(saved)}});await settle();
 assert.deepEqual(activeMap(reloaded,'search-location-map').ids,['city:Solymár']);
 assert.doesNotMatch(reloaded.document.getElementById('location-chips').innerHTML,/Vénkert/);
});

test('landing retains attribution while guest search/property steps have no per-step source footer',async()=>{
 const t=await setup({hosted:true,hash:'#landing',mockMaps:true});await settle();
 const assertCompact=html=>{assert.equal((html.match(/>Források<\/a>/g)||[]).length,1);assert.match(html,/href="\/THIRD-PARTY-NOTICES\.txt"[^>]*>Források/);assert.doesNotMatch(html,/landing-location-source|class="location-source"|street-source|neighborhood-source|Városkörnyékek:|Városrészek: <a|Utcák: <a|Magyar Posta Partner Extra/);};
 assertCompact(t.document.getElementById('app').innerHTML);
 const assertForm=()=>assert.doesNotMatch(t.document.getElementById('app').innerHTML,/form-sources-footer|>Források<\/a>|class="location-source"/);
 t.ui.startOnboarding('search',null,[getLocation('city:Debrecen')]);await settle();assertForm();
 await t.click({action:'landing'});t.ui.startOnboarding('property',null,[]);await settle();assertForm();
 assert.equal(t.document.getElementById('street-source'),null);
 assert.doesNotMatch(t.document.getElementById('f-street').getAttribute('aria-describedby')||'',/street-source/);
 const notices=await fs.readFile(new URL('../dist/THIRD-PARTY-NOTICES.txt',import.meta.url),'utf8');
 for(const provider of ['KSH','OpenStreetMap contributors','Magyar Posta'])assert.ok(notices.includes(provider),provider+' attribution must remain available from the single source link');
});

test('map child selection replaces its selected ancestors on the public map and owned search while retaining unrelated places',async()=>{
 const pest=getLocation('neighborhood:3c4a84155a32b95a18f2e0da'),ward=getLocation('neighborhood:0ab2e492e16ec4c7f9ec10f8'),child=getLocation('neighborhood:004a6fde01726bde5e318d21'),other=debrecenQuarter('Vénkert');
 assert.equal(pest.name,'Pest');assert.equal(ward.name,'VIII. kerület');assert.equal(child.name,'Ganznegyed');
 for(const landing of [true,false]){
  const t=await setup(landing?{hosted:true,hash:'#map-search',mockMaps:true}:{mockMaps:true});
  if(!landing)t.ui.openEditor('search');await settle();
  const map=activeMap(t,landing?'landing-location-map':'search-location-map');
  assert.equal(map.select(other.id),true);assert.equal(map.select(pest.id),true);
  assert.equal(map.select(ward.id,{ancestorIds:[pest.id,other.id,'city:Debrecen','not-a-canonical-id']}),true);
  assert.deepEqual(map.ids,[other.id,ward.id],'Only canonical ancestors from the target city may be replaced');
  assert.equal(map.select(child.id,{ancestorIds:[ward.id,pest.id]}),true);
  assert.deepEqual(map.ids,[other.id,child.id],'A finer neighborhood must narrow its whole selected ward instead of leaving broad OR criteria');
  assert.equal(map.select(child.id,{ancestorIds:[ward.id,pest.id]}),true);
  assert.deepEqual(map.ids,[other.id],'Toggling off still removes only the exact target');
 }
});

test('ancestor replacement succeeds at the supported place limit and text selection remains additive',async()=>{
 const pest=getLocation('neighborhood:3c4a84155a32b95a18f2e0da'),ward=getLocation('neighborhood:0ab2e492e16ec4c7f9ec10f8'),child=getLocation('neighborhood:004a6fde01726bde5e318d21');
 const other=locations.filter(item=>item.kind==='city'&&item.city!=='Budapest').slice(0,MAX_SEARCH_LOCATIONS-1);
 const t=await setup({hosted:true,hash:'#landing',mockMaps:true});t.ui.startOnboarding('search',null,[pest,...other]);await settle();
 const map=activeMap(t,'search-location-map');assert.equal(map.ids.length,MAX_SEARCH_LOCATIONS);
 assert.equal(map.select(ward.id,{ancestorIds:[pest.id]}),true);assert.equal(map.ids.length,MAX_SEARCH_LOCATIONS);assert.ok(!map.ids.includes(pest.id));
 assert.equal(map.select(child.id,{ancestorIds:[ward.id,pest.id]}),true);assert.equal(map.ids.length,MAX_SEARCH_LOCATIONS);assert.ok(!map.ids.includes(ward.id));
 assert.deepEqual(storedOnboarding(t).data.locationIds,[...other.map(item=>item.id),child.id]);
 const owned=await setup({mockMaps:true});owned.ui.openEditor('search');await settle();
 const ownedMap=activeMap(owned,'search-location-map');ownedMap.select(child.id);
 await chooseLocation(owned,pest.id);assert.deepEqual(ownedMap.ids,[child.id,pest.id],'The text picker must keep its ordinary multi-location OR semantics');
});

test('map town and administrative district labels work on both the public map and owned search forms',async()=>{
 const city=getLocation('city:Debrecen'),other=getLocation('city:Solymár'),ward=getLocation('district:Budapest:8');
 const pest=getLocation('neighborhood:3c4a84155a32b95a18f2e0da'),wardArea=getLocation('neighborhood:0ab2e492e16ec4c7f9ec10f8'),child=getLocation('neighborhood:004a6fde01726bde5e318d21');
 for(const landing of [true,false]){
  const t=await setup(landing?{hosted:true,hash:'#map-search',mockMaps:true}:{mockMaps:true});
  if(!landing)t.ui.openEditor('search');await settle();
  const map=activeMap(t,landing?'landing-location-map':'search-location-map');
  assert.equal(map.select(city.id),true);assert.equal(map.select(other.id),true);
  assert.equal(map.select(city.id),true);assert.deepEqual(map.ids,[other.id]);
  assert.equal(map.select(pest.id),true);assert.equal(map.select(ward.id,{ancestorIds:[pest.id]}),true);
  assert.deepEqual(map.ids,[other.id,ward.id]);
  assert.equal(map.select(child.id,{ancestorIds:[ward.id,wardArea.id,pest.id]}),true);
  assert.deepEqual(map.ids,[other.id,child.id],'A finer neighborhood replaces its canonical administrative district alias');
  assert.equal(map.select(child.id),true);assert.deepEqual(map.ids,[other.id]);
 }
});


function removeSelectedPlace(chips,id){
 const target={dataset:{removeLocation:id},closest:selector=>selector==='[data-remove-location]'?target:null};
 chips.handlers.click({target});
}
function assertInlinePlaceField(t,chips,input){
 const html=t.document.html,chipAt=html.indexOf(`id="${chips.id}"`),inputAt=html.indexOf(`id="${input.id}"`);
 assert.ok(chips.classList.contains('location-field-chips'),'Selected places belong to the shared in-field layout');
 assert.ok(chipAt>=0&&inputAt>chipAt,'Selected chips precede the editable query inside the same field');
 assert.match(html,/location-input-wrap multi-location-field/);
 assert.doesNotMatch(chips.innerHTML,/data-location-selection-toggle|location-selection-more/,'Every selection stays directly removable without a disclosure');
}

test('mobile public-map selections retain every directly removable ID inside the query field',async()=>{
 const t=await setup({hosted:true,hash:'#map-search',mockMaps:true,mobile:true});await settle();
 const chips=t.document.getElementById('landing-location-chips'),input=t.document.getElementById('landing-location-input'),map=activeMap(t,'landing-location-map');
 assertInlinePlaceField(t,chips,input);assert.equal(chips.innerHTML,'');
 const ids=['city:Debrecen','city:Solymár','city:Szeged','city:Pilisvörösvár'];
 for(const id of ids)assert.equal(map.select(id),true);
 assertInlinePlaceField(t,chips,input);assert.equal((chips.innerHTML.match(/data-remove-location=/g)||[]).length,4);
 assert.match(chips.innerHTML,/Debrecen/);assert.match(chips.innerHTML,/Pilisvörösvár/);
 input.value='Újabb település';removeSelectedPlace(chips,'city:Solymár');
 assert.deepEqual(map.ids,['city:Debrecen','city:Szeged','city:Pilisvörösvár']);assert.equal(input.value,'Újabb település');assert.equal(t.document.activeElement,input);
 const outside=t.document.getElementById('landing-location-map');outside.closest=()=>null;await t.document.handlers.pointerdown({target:outside});assertInlinePlaceField(t,chips,input);
 for(const id of [...map.ids])removeSelectedPlace(chips,id);
 assert.equal(chips.innerHTML,'');assert.equal(t.document.activeElement,input);
});

test('mobile owned and guest in-field selections preserve draft choices and local editor state',async()=>{
 for(const guest of [false,true]){
  const t=await setup({hosted:guest,hash:guest?'#landing':'',mockMaps:true,mobile:true});await settle();
  if(guest)t.ui.startOnboarding('search',null,[]);else t.ui.openEditor('search');await settle();
  const chips=t.document.getElementById('location-chips'),map=activeMap(t,'search-location-map'),input=t.document.getElementById('location-input');
  assertInlinePlaceField(t,chips,input);
  for(const id of ['city:Debrecen','city:Solymár','city:Szeged'])assert.equal(map.select(id),true);
  input.value='megőrzött lekérdezés';removeSelectedPlace(chips,'city:Debrecen');
  assert.equal(input.value,'megőrzött lekérdezés');assert.deepEqual(map.ids,['city:Solymár','city:Szeged']);assert.equal(t.document.activeElement,input);
  if(guest)assert.deepEqual(storedOnboarding(t).data.locationIds,['city:Solymár','city:Szeged']);
  key(input,'Escape');assertInlinePlaceField(t,chips,input);assert.ok(t.document.getElementById('entity-form'),'Autocomplete dismissal must not close the wizard or hide selections');
 }
});

test('responsive search workspaces retain the exact property location form unchanged',async()=>{
 const t=await setup({mockMaps:true});t.ui.openEditor('search');await settle();
 assert.ok(t.document.getElementById('location-picker').classList.contains('location-search-layout'));
 assert.match(t.document.getElementById('app').innerHTML,/class="location-search-controls"/);
 t.ui.openEditor('property');await settle();
 assert.equal(t.document.getElementById('location-picker').classList.contains('location-search-layout'),false);
 assert.equal(t.document.getElementById('location-chips').classList.contains('compact-location-chips'),false);assert.equal(t.document.getElementById('location-chips').classList.contains('adaptive-location-chips'),false);
 assert.equal(t.document.getElementById('search-location-map'),null);
 assert.ok(t.document.getElementById('f-street'));assert.ok(t.document.getElementById('f-houseNumber'));
});


test('role-specific first steps require an illustrated type and explicit Next without saving',async()=>{
 for(const kind of ['search','property'])for(const guest of [false,true]){
  const draft=onboardingHelpers.createDraft(kind,{}, {editor:{titleGenerated:true}}),typeStep=kind==='property'?0:1,locationStep=1-typeStep;
  const t=await setup(guest?{hosted:true,captureTimers:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}}:{});
  if(!guest)t.ui.openEditor(kind);
  let writes=0;const save=t.model?.saveEntity;if(save)t.model.saveEntity=(...args)=>{writes++;return save(...args);};
  const locationTopic=t.document.getElementById('editor-step-'+locationStep),typeTopic=t.document.getElementById('editor-step-'+typeStep),group=t.document.getElementById('property-type-options'),form=t.document.getElementById('entity-form');
  assert.equal(locationTopic.contains(group),false);assert.equal(typeTopic.contains(group),true);assert.equal(locationTopic.contains(t.document.getElementById('location-input')),true);
  if(kind==='property')for(const name of ['street','houseNumber','postalCode'])assert.equal(locationTopic.contains(t.document.getElementById('f-'+name)),true);
  for(const value of ['Lakás','Ház','Telek','Üzlethelyiség']){const card=propertyTypeCard(t,value);assert.equal(card.type,'button');assert.equal(card.getAttribute('aria-pressed'),'false');}
  assert.equal((t.document.html.match(/class="property-type-illustration"/g)||[]).length,4);
  const requireType=async()=>{await editorAction(t,'editor-next');assert.equal(editorStep(t),typeStep);const error=t.document.getElementById('property-type-error');assert.equal(error.hidden,false);assert.equal(error.getAttribute('role'),'alert');assert.ok(error.classList.contains('editor-field-error'));assert.ok(error.textContent);assert.equal(t.document.activeElement,error);selectEditorType(t,'Lakás');assert.equal(editorStep(t),typeStep,'A type-card click only selects its value');await editorAction(t,'editor-next');};
  if(kind==='property')await requireType();
  if(guest){const input=t.document.getElementById('location-input');input.value='Debrecen';input.handlers.input();const lookup=t.timers.findLast(timer=>timer.delay===200);assert.ok(lookup);await lookup.callback();await settle();const target={dataset:{locationId:'city:Debrecen'},closest:()=>target};t.document.getElementById('location-options').handlers.click({target});}
  else await chooseLocation(t,'city:Debrecen');
  if(kind==='property'){t.document.getElementById('f-street').value=testStreetName(t);t.document.getElementById('f-houseNumber').value='12';}
  await editorAction(t,'editor-next');assert.equal(editorStep(t),locationStep+1,'A valid location advances exactly one topic');
  if(kind==='search')await requireType();
  assert.equal(editorStep(t),2);assert.equal(t.document.getElementById('f-type').value,'Lakás');assert.equal(writes,0);
  const price=t.document.getElementById(kind==='property'?'f-price':'f-maxPrice');price.value='83';
  await editorAction(t,'editor-step-button-'+typeStep);selectEditorType(t,'Lakás');assert.equal(editorStep(t),typeStep,'Re-selecting the required type does not navigate or clear it');await advanceEditor(t,2);assert.equal(price.value,'83');assert.equal(t.document.getElementById('entity-form'),form);
  await editorAction(t,'editor-step-button-'+typeStep);await chooseEditorType(t,'Ház');await advanceEditor(t,2);assert.equal(propertyTypeCard(t,'Lakás').getAttribute('aria-pressed'),'false');assert.equal(t.document.getElementById('f-type').value,'Ház');
  if(kind==='property')assert.equal(t.document.getElementById('f-lotArea').required,true);else assert.equal(t.document.getElementById('floors-group').disabled,true);
  assert.equal(price.value,'83');assert.equal(writes,0);
  if(guest){const saved=storedOnboarding(t);assert.equal(saved.data.type,'Ház');assert.equal(saved.step,2);assert.equal(saved.editor.layoutVersion,onboardingHelpers.DRAFT_EDITOR_LAYOUT_VERSION);assert.equal(saved.phase,'editing');}
 }
});

test('restored and owned preselected types remain on their role-specific topic until explicit Next',async()=>{
 for(const kind of ['search','property']){
  const typeStep=kind==='property'?0:1,draft=onboardingHelpers.updateDraft(onboardingHelpers.createDraft(kind,{type:'Ház',locationIds:['city:Debrecen'],locationId:'city:Debrecen',street:testStreetName(),houseNumber:'12'},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:true}}),{step:typeStep});
  const guest=await setup({hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}});
  assert.equal(editorStep(guest),typeStep);assert.equal(propertyTypeCard(guest,'Ház').getAttribute('aria-pressed'),'true');selectEditorType(guest,'Ház');assert.equal(storedOnboarding(guest).step,typeStep);await advanceEditor(guest,2);
  const owned=await setup();owned.ui.openEditor(kind,kind==='property'?'own-p1':'own-s1');assert.equal(editorStep(owned),0);if(typeStep)await editorAction(owned,'editor-next');assert.equal(editorStep(owned),typeStep);
  const savedType=owned.document.getElementById('f-type').value;assert.equal(propertyTypeCard(owned,savedType).getAttribute('aria-pressed'),'true');selectEditorType(owned,savedType);assert.equal(editorStep(owned),typeStep);await advanceEditor(owned,2);
 }
});

test('the mounted guest editor migrates legacy five-step storage once and persists edits through its equality fence',async()=>{
 const origin=onboardingHelpers.originFromListing('property',publicSourceKey('property','f'));
 const legacy=onboardingHelpers.createDraft('search',{title:'Régi, saját keresésem',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:'89.5',minArea:'45',description:'Régi szabad szöveg'},{origin,editor:{locations:[getLocation('city:Debrecen')],query:'Csapó',titleGenerated:false,completedSteps:[0,1,2,3]}});
 delete legacy.editor.layoutVersion;legacy.step=4;
 const t=await setup({hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(legacy)}});
 assert.equal(editorStep(t),5,'An old final topic restores at the new final topic, not the amenities screen');
 const field=t.document.getElementById('f-description');field.value='Az új felületen folytatott leírás';t.document.getElementById('entity-form').handlers.input({target:field});
 const saved=storedOnboarding(t);assert.equal(saved.id,legacy.id);assert.equal(saved.creationRequestId,legacy.creationRequestId);assert.deepEqual(saved.origin,origin);assert.equal(saved.editor.layoutVersion,onboardingHelpers.DRAFT_EDITOR_LAYOUT_VERSION);assert.equal(saved.step,5);assert.equal(saved.editor.query,'Csapó');assert.equal(saved.data.description,field.value);assert.equal(saved.data.maxPrice,'89.5');assert.equal(saved.data.title,'Régi, saját keresésem');
 assert.deepEqual(saved.editor.completedSteps,[0,1,2,3,4]);
 await t.click({action:'landing'});t.ctx.location.hash='#onboarding';await t.ui.render();assert.equal(editorStep(t),5);assert.equal(t.document.getElementById('f-description').value,field.value);assert.equal(storedOnboarding(t).editor.layoutVersion,onboardingHelpers.DRAFT_EDITOR_LAYOUT_VERSION);
});


function illustratedAttribute(t,name,index){const button=t.document.getElementById(`attribute-${name}-${index}`);assert.ok(button,`Missing illustrated ${name} option ${index}`);return button;}
function clickIllustrated(t,name,index){const button=illustratedAttribute(t,name,index);button.handlers.click({target:button,currentTarget:button,preventDefault(){}});return button;}
function changeChoice(t,input,checked){input.checked=checked;const event={target:input,currentTarget:input};input.handlers.change?.(event);t.document.getElementById('entity-form').handlers.change?.(event);}

test('optional illustrated seller attributes toggle off, retain other fields and keep help separate from selection',async()=>{
 const t=await setup(),listeners=Object.fromEntries(['pointerdown','focusin','keydown'].map(type=>[type,t.document.listenerCount(type)]));t.ui.openEditor('property','own-p1');await advanceEditor(t,3);
 const form=t.document.getElementById('entity-form'),title=t.document.getElementById('f-title'),originalTitle=title.value;let writes=0;t.model.saveEntity=()=>{writes++;};
 for(const name of ['condition','view','building','ceilingHeight']){
  const input=t.document.getElementById('f-'+name);assert.equal(input.type,'hidden');
  if(input.value){const matching=[0,1,2,3,4,5,6,7,8,9,10,11].map(index=>t.document.getElementById(`attribute-${name}-${index}`)).find(button=>button?.getAttribute('data-attribute-value')===input.value);assert.ok(matching);matching.handlers.click({target:matching,currentTarget:matching,preventDefault(){}});assert.equal(input.value,'');}
  const button=clickIllustrated(t,name,0),value=button.getAttribute('data-attribute-value');assert.equal(input.value,value);assert.equal(button.getAttribute('aria-pressed'),'true');assert.equal(editorStep(t),3);
  clickIllustrated(t,name,0);assert.equal(input.value,'','Clicking a selected optional single choice removes it');assert.equal(button.getAttribute('aria-pressed'),'false');assert.equal(editorStep(t),3);
  clickIllustrated(t,name,1);assert.equal(input.value,illustratedAttribute(t,name,1).getAttribute('data-attribute-value'));
 }
 const building=t.document.getElementById('f-building'),before=building.value,help=t.document.getElementById('building-help-property-0');assert.ok(help);help.handlers.click({target:help,currentTarget:help,preventDefault(){},stopPropagation(){}});
 assert.equal(t.document.getElementById('building-help-panel').hidden,false);assert.equal(help.getAttribute('aria-expanded'),'true');assert.equal(building.value,before);assert.equal(t.document.getElementById('entity-form'),form);assert.equal(editorStep(t),3);assert.equal(writes,0);
 await editorAction(t,'building-help-close');assert.equal(t.document.getElementById('building-help-panel').hidden,true);assert.equal(building.value,before);assert.equal(title.value,originalTitle);
 await editorAction(t,'editor-step-button-2');await editorAction(t,'editor-step-button-3');assert.equal(building.value,before);assert.equal(writes,0);
 await t.click({action:'editor-cancel'});for(const [type,count] of Object.entries(listeners))assert.equal(t.document.listenerCount(type),count,`${type} help listeners are cleaned up when the editor closes`);
 const legacy=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('property',{type:'Lakás',locationId:'city:Debrecen',street:testStreetName(),houseNumber:'12',price:'85',area:'60',wholeRooms:'2',condition:'Felújított',building:'Vert fal'},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:true}}),{step:3});
 const guest=await setup({hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(legacy)}}),condition=guest.document.getElementById('f-condition'),unknownBuilding=illustratedAttribute(guest,'building',propertyAttributes.BUILDING_OPTIONS.length);
 assert.equal(condition.value,'Felújított','Restoring a raw legacy draft keeps its saved text until an explicit edit');
 assert.equal(illustratedAttribute(guest,'condition',3).getAttribute('aria-pressed'),'true','The known legacy alias highlights its canonical illustrated option');
 assert.equal(unknownBuilding.getAttribute('data-attribute-value'),'Vert fal');assert.equal(unknownBuilding.getAttribute('aria-pressed'),'true','An unknown legacy wall value stays selected on its extra choice');
 clickIllustrated(guest,'condition',3);assert.equal(condition.value,'','One click clears an already-selected known alias');assert.equal(illustratedAttribute(guest,'condition',3).getAttribute('aria-pressed'),'false');assert.equal(storedOnboarding(guest).data.condition,'');assert.equal(storedOnboarding(guest).data.building,'Vert fal');assert.equal(editorStep(guest),3);
 await guest.click({action:'landing'});guest.ctx.location.hash='#onboarding';await guest.ui.render();assert.equal(guest.document.getElementById('f-condition').value,'');assert.equal(guest.document.getElementById('f-building').value,'Vert fal');assert.equal(illustratedAttribute(guest,'building',propertyAttributes.BUILDING_OPTIONS.length).getAttribute('aria-pressed'),'true');
});

test('guest illustrated search choices remain independent and persist explicit clearing without advancing',async()=>{
 const draft=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('search',{type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:true}}),{step:3});
 const t=await setup({hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}}),form=t.document.getElementById('entity-form');
 for(const [name,values] of [['conditions',propertyAttributes.CONDITION_OPTIONS],['views',propertyAttributes.VIEW_OPTIONS],['buildings',propertyAttributes.BUILDING_OPTIONS]]){
  const first=editorChoice(t,name,values[0]),second=editorChoice(t,name,values[1]);changeChoice(t,first,true);changeChoice(t,second,true);changeChoice(t,first,false);
  assert.deepEqual(storedOnboarding(t).data[name],[values[1]]);assert.equal(second.checked,true);assert.equal(editorStep(t),3);assert.equal(t.document.getElementById('entity-form'),form);
 }
 const ceiling=t.document.getElementById('f-ceilingHeight');clickIllustrated(t,'ceilingHeight',0);assert.ok(ceiling.value);clickIllustrated(t,'ceilingHeight',0);assert.equal(ceiling.value,'');assert.equal(storedOnboarding(t).data.ceilingHeight,'');
 const selected=storedOnboarding(t).data.buildings,help=t.document.getElementById('building-help-search-0');help.handlers.click({target:help,currentTarget:help,preventDefault(){},stopPropagation(){}});assert.equal(t.document.getElementById('building-help-panel').hidden,false);assert.deepEqual(storedOnboarding(t).data.buildings,selected);await editorAction(t,'building-help-close');
 await t.click({action:'landing'});t.ctx.location.hash='#onboarding';await t.ui.render();assert.equal(editorStep(t),3);assert.equal(editorChoice(t,'buildings',propertyAttributes.BUILDING_OPTIONS[1]).checked,true);assert.equal(editorChoice(t,'buildings',propertyAttributes.BUILDING_OPTIONS[0]).checked,false);assert.equal(t.document.getElementById('f-ceilingHeight').value,'');
});

test('the responsive step menu owns only named progress controls and the reordered attributes keep floor and lift together',async()=>{
 for(const kind of ['property','search'])for(const guest of [false,true]){
  const draft=onboardingHelpers.createDraft(kind,{type:'Lakás',locationIds:['city:Debrecen'],locationId:'city:Debrecen',street:testStreetName(),houseNumber:'1',maxPrice:90,minArea:40},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:true}});
  const t=await setup(guest?{hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}}:{});if(!guest)t.ui.openEditor(kind,kind==='property'?'own-p1':'own-s1');const nav=t.document.getElementById('editor-navigation'),form=t.document.getElementById('entity-form');assert.ok(nav);
  for(const id of Array.from({length:6},(_unused,index)=>`editor-step-button-${index}`))assert.equal(nav.contains(t.document.getElementById(id)),true,`${id} belongs to the common responsive step menu`);
  for(const id of ['editor-next','editor-back','editor-save','editor-next-top','editor-back-top','editor-save-top']){const action=t.document.getElementById(id);assert.ok(action,id);assert.equal(nav.contains(action),false,'Actions belong to the content, separate from the responsive step menu');assert.equal(form.contains(action),true);}
  assert.equal(form.contains(nav),true);assert.ok(t.document.html.indexOf('id="editor-navigation"')<t.document.html.indexOf('id="editor-step-0"'),'The named step navigation remains separate from the mounted content');
  const content=t.document.getElementById('editor-content'),header=t.document.getElementById('editor-header');assert.ok(content);assert.ok(header);assert.equal(content.contains(header),true,'The main title belongs to the form content rather than appearing over the step navigation');assert.equal(nav.contains(header),false);assert.equal(form.contains(header),true);
  for(const id of ['editor-next-top','editor-back-top','editor-save-top'])assert.equal(header.contains(t.document.getElementById(id)),true,`${id} belongs to the same header row as the main title`);
  assert.doesNotMatch(t.document.html,/<div class="eyebrow">(?:Keresés|Eladó ingatlan)<\/div>|Csak azt jelöld meg, ami fontos/);
  const bounds=t.document.getElementById('editor-step-2');for(const [id,label] of [['editor-price-heading','Ár'],['editor-size-heading','Méret']]){const heading=t.document.getElementById(id);assert.ok(heading);assert.equal(heading.tagName,'H3');assert.equal(bounds.contains(heading),true);assert.ok(t.document.html.includes(` id="${id}"`));assert.match(t.document.html,new RegExp(`<h3\\b[^>]*id="${id}"[^>]*>${label}<\\/h3>`));}
  const positionsInBounds=['editor-price-heading',kind==='property'?'f-price':'f-maxPrice','editor-size-heading',kind==='property'?'f-area':'f-minArea'].map(id=>t.document.html.indexOf(`id="${id}"`));assert.deepEqual(positionsInBounds,[...positionsInBounds].sort((left,right)=>left-right),'Price and size headings precede their existing editable fields');
  for(const index of [2,3]){const anchor=t.document.getElementById(`editor-heading-${index}`);assert.ok(anchor,'Accessible topic labels remain available for navigation and validation focus');assert.equal(t.document.getElementById('editor-step-'+index).getAttribute('aria-labelledby'),anchor.id);}
  const ids=kind==='property'?['f-condition','f-floor','f-elevator','f-constructionYear','f-view','f-building','f-ceilingHeight']:['conditions-group','floors-group','f-elevator','constructionAges-group','views-group','buildings-group','f-ceilingHeight'];
  const section=t.document.getElementById('editor-step-3');for(const id of ids)assert.equal(section.contains(t.document.getElementById(id)),true,`${id} belongs to the attribute topic`);
  const positions=ids.map(id=>t.document.html.indexOf(`id="${id}"`));assert.deepEqual(positions,[...positions].sort((left,right)=>left-right),'The attributes follow condition, floor/lift, age, view, wall and ceiling order');
  const floorGroup=t.document.getElementById(kind==='property'?'property-floor-field':'floors-group');assert.equal(floorGroup.contains(t.document.getElementById('f-elevator')),true);
 }
});

test('floor exclusions, raised ground floors and legacy exact upper floors survive actual owner saves',async()=>{
 const raw=configuredCriteriaRaw('property');Object.assign(raw.properties.find(item=>item.id==='own-p1'),{floor:12,buildingFloors:12,floorIsUpperRange:false});
 const t=await setup({initialRaw:raw});t.ui.openEditor('property','own-p1');const form=t.document.getElementById('entity-form');
 const floor=t.document.getElementById('f-floor'),floorCards=t.document.getElementById('entity-form').querySelectorAll('button').filter(button=>button.dataset.buildingNumber==='floor');
 assert.equal(floor.type,'hidden');assert.deepEqual(floorCards.map(button=>button.dataset.buildingNumberValue),['-1','0','0.5','1','2','3','4','5','6','7','8','other']);
 assert.equal(floor.value,'12','An existing exact upper floor remains available through the Other control');assert.equal(t.document.getElementById('f-floorOther').value,'12');
 const buildingFloors=t.document.getElementById('f-buildingFloors'),buildingOther=t.document.getElementById('f-buildingFloorsOther');assert.equal(buildingFloors.type,'hidden');assert.equal(buildingOther.type,'number');assert.equal(buildingOther.getAttribute('min'),'9');assert.equal(buildingOther.getAttribute('max'),'200');assert.equal(buildingOther.step,'1');assert.equal(buildingOther.required,true);
 await advanceEditor(t,5);submitEditor(t);await settle();let property=t.model.getState().properties.find(item=>item.id==='own-p1');assert.equal(property.floor,12);assert.equal(property.floorIsUpperRange,false);assert.equal(property.buildingFloors,12,'Opening and saving an old profile must preserve the exact floor used for top-floor checks');
 t.ui.openEditor('property','own-p1');await advanceEditor(t,3);chooseOptionalCard(t,'floor',9);await advanceEditor(t,5);submitEditor(t);await settle();property=t.model.getState().properties.find(item=>item.id==='own-p1');assert.equal(property.floor,9);assert.equal(property.floorIsUpperRange,false,'The Other control preserves the exact ninth floor');
 t.ui.openEditor('property','own-p1');await advanceEditor(t,3);chooseOptionalCard(t,'floor',.5);chooseOptionalCard(t,'buildingFloors',0);await advanceEditor(t,4);chooseOptionalCard(t,'privateGarden',false);assert.equal(t.document.getElementById('f-sharedGarden'),null);
 await advanceEditor(t,5);submitEditor(t);await settle();property=t.model.getState().properties.find(item=>item.id==='own-p1');assert.equal(property.floor,.5);assert.equal(property.floorIsUpperRange,false);assert.equal(property.buildingFloors,0);assert.equal(property.privateGarden,false);assert.equal(Object.hasOwn(property,'sharedGarden'),false);
 t.ui.openEditor('property','own-p1');assert.equal(t.document.getElementById('f-floor').value,'0.5');assert.equal(t.document.getElementById('f-buildingFloors').value,'0');assert.equal(t.document.getElementById('f-privateGarden').value,'false');
 await advanceEditor(t,3);chooseOptionalCard(t,'buildingFloors',null);await editorAction(t,'editor-next');assert.equal(editorStep(t),3);const error=t.document.getElementById('buildingFloors-validation-error');assert.equal(error.hidden,false);assert.equal(error.getAttribute('role'),'alert');assert.ok(error.classList.contains('editor-field-error'));assert.equal(t.document.activeElement,error);assert.ok(error.textContent);chooseOptionalCard(t,'buildingFloors',0);assert.equal(error.hidden,true);assert.equal(error.textContent,'');await advanceEditor(t,4);chooseOptionalCard(t,'privateGarden',null);await advanceEditor(t,5);submitEditor(t);await settle();property=t.model.getState().properties.find(item=>item.id==='own-p1');assert.equal(property.buildingFloors,0,'A required known building height must be restored before saving');assert.equal(property.privateGarden,null,'Optional garden information can still be cleared');assert.equal(Object.hasOwn(property,'sharedGarden'),false);
 t.ui.openEditor('search','own-s1');for(const id of ['f-excludeTopFloor','f-excludeGroundFloorAndBelow','f-airConditioning','f-privateGarden'])changeChoice(t,t.document.getElementById(id),true);
 await advanceEditor(t,5);submitEditor(t);await settle();let search=t.model.getState().searches.find(item=>item.id==='own-s1');for(const key of ['excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'])assert.equal(search[key],true,key);assert.equal(Object.hasOwn(search,'sharedGarden'),false);
 t.ui.openEditor('search','own-s1');for(const id of ['f-excludeTopFloor','f-excludeGroundFloorAndBelow','f-airConditioning','f-privateGarden']){assert.equal(t.document.getElementById(id).checked,true);changeChoice(t,t.document.getElementById(id),false);}
 await advanceEditor(t,5);submitEditor(t);await settle();search=t.model.getState().searches.find(item=>item.id==='own-s1');for(const key of ['excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'])assert.equal(search[key],false,key);assert.equal(Object.hasOwn(search,'sharedGarden'),false);
 assert.notEqual(t.document.getElementById('entity-form'),form);
 for(const [value,stale] of [[9,''],[10,'12']]){
  const draft=onboardingHelpers.createDraft('property',{type:'Lakás',floor:value,buildingFloors:value},{editor:{floorOther:stale,buildingFloorsOther:stale}});
  const resumed=await setup({hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}});
  for(const name of ['floor','buildingFloors']){
   assert.equal(resumed.document.getElementById('f-'+name).value,String(value));
   assert.equal(resumed.document.getElementById('f-'+name+'Other').value,String(value),'A formerly numbered draft value must survive unused Other metadata');
  }
 }
});

test('garden controls apply only to flats while land disables residential comfort criteria',async()=>{
 for(const kind of ['property','search'])for(const type of ['Lakás','Ház','Telek','Üzlethelyiség']){
  const t=await setup();t.ui.openEditor(kind,kind==='property'?'own-p1':'own-s1');
  if(kind==='property')t.document.getElementById('f-privateGarden').value='true';else changeChoice(t,t.document.getElementById('f-privateGarden'),true);assert.equal(t.document.getElementById('f-sharedGarden'),null);
  await editorAction(t,'editor-step-button-1');chooseEditorType(t,type);if(kind==='property'&&type==='Ház')t.document.getElementById('f-lotArea').value='650';await advanceEditor(t,4);
  const applicable=type==='Lakás',group=t.document.getElementById('entity-gardens');assert.equal(group.offsetParent!==null,applicable);
  assert.equal(t.document.getElementById('f-privateGarden').disabled,!applicable);
  if(kind==='search')assert.equal(t.document.getElementById('f-airConditioning').disabled,type==='Telek');
  if(type==='Ház'){await advanceEditor(t,5);submitEditor(t);await settle();const saved=t.model.getState()[kind==='property'?'properties':'searches'].find(item=>item.id===(kind==='property'?'own-p1':'own-s1'));assert.equal(saved.privateGarden,kind==='property'?null:false,'Hidden flat-specific intent cannot leak into a saved house');assert.equal(Object.hasOwn(saved,'sharedGarden'),false);}
 }
});


test('a late same-session save receipt leaves the saving screen after another tab has cleared their shared draft',async()=>{
 for(const deliverStorageEvent of [false,true]){
  const data={title:'Két fülből ugyanazzal a nyugtával mentett keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40,minRooms:null};
  const account=createModel({getItem:()=>null,setItem:()=>{}}).getState().user;
  const draft=onboardingHelpers.prepareDraftSave(onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data)),account);
  const sharedStorage=new Map([[onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(draft)],['otthonra.api','same-auth-session']]),requests=[];
  let releaseFirst,releaseSecond,secondDocument,secondWindowEvents;
  const secondPending=setup({hosted:true,authenticated:true,hash:'#register',regionStorage:sharedStorage,onDocument:(document,events)=>{secondDocument=document;secondWindowEvents=events;},apiOverrides:{saveEntity:async(kind,payload,id,options)=>{requests.push({tab:'second',receipt:options.creationRequestId});return await new Promise(resolve=>{releaseSecond=()=>resolve({id:'shared-receipt-search',...payload});});}}});
  await settle();assert.equal(typeof releaseSecond,'function','The second tab has its keyed POST in flight before the first tab finishes');
  const firstPending=setup({hosted:true,authenticated:true,hash:'#register',regionStorage:sharedStorage,apiOverrides:{saveEntity:async(kind,payload,id,options)=>{requests.push({tab:'first',receipt:options.creationRequestId});return await new Promise(resolve=>{releaseFirst=()=>resolve({id:'shared-receipt-search',...payload});});}}});
  await settle();assert.equal(typeof releaseFirst,'function');assert.deepEqual(requests.map(request=>request.receipt),[draft.creationRequestId,draft.creationRequestId]);
  releaseFirst();const first=await firstPending;await settle();assert.equal(first.ctx.location.hash,'#searches');assert.equal(sharedStorage.has(onboardingHelpers.DRAFT_STORAGE_KEY),false,'The first successful tab clears the shared completed draft');
  if(deliverStorageEvent){await secondWindowEvents.storage({type:'storage',key:onboardingHelpers.DRAFT_STORAGE_KEY,newValue:null});await settle();}
  assert.equal(secondDocument.getElementById('entity-form'),null,'A cleared in-flight draft must never be recreated as a fresh editor');
  releaseSecond();const second=await secondPending;await settle();
  assert.equal(second.ctx.location.hash,'#searches',`${deliverStorageEvent?'Delivered':'Undelivered'} storage event: a valid late receipt returns to the owned workspace`);
  assert.match(second.document.getElementById('app').innerHTML,/class="sidebar"/);assert.doesNotMatch(second.document.getElementById('app').innerHTML,/onboarding-save-panel|id="entity-form"|id="hosted-auth-form"/);
  assert.equal(sharedStorage.has(onboardingHelpers.DRAFT_STORAGE_KEY),false);assert.equal(sharedStorage.get('otthonra.api'),'same-auth-session');assert.ok(second.getSelectedModel());
  assert.deepEqual(requests.map(request=>request.receipt),[draft.creationRequestId,draft.creationRequestId],'Each tab uses its original idempotency receipt and completion triggers no extra POST');
 }
});


test('a same-session account lookup completing after another tab saved the draft opens the workspace without a new POST',async()=>{
 for(const deliverStorageEvent of [false,true]){
  const data={title:'Másik fülön már elmentett keresés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40,minRooms:null};
  const baseline=createModel({getItem:()=>null,setItem:()=>{}}).getState(),draft=onboardingHelpers.prepareDraftSave(onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',data)),baseline.user);
  const sharedStorage=new Map([[onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(draft)],['otthonra.api','same-auth-session']]),requests=[];
  let releaseLookup,reads=0,secondDocument,secondWindowEvents;
  const secondPending=setup({hosted:true,authenticated:true,hash:'#register',regionStorage:sharedStorage,onDocument:(document,events)=>{secondDocument=document;secondWindowEvents=events;},apiOverrides:{getState:async()=>++reads===1?await new Promise(resolve=>{releaseLookup=()=>resolve(baseline);}):baseline,saveEntity:async()=>{requests.push('unexpected-second-post');throw new Error('The cleared draft must never be posted again');}}});
  await settle();assert.equal(typeof releaseLookup,'function');
  const first=await setup({hosted:true,authenticated:true,hash:'#register',regionStorage:sharedStorage,apiOverrides:{saveEntity:async(kind,payload,id,options)=>{requests.push(options.creationRequestId);return{id:'already-saved-in-first-tab',...payload};}}});
  assert.equal(first.ctx.location.hash,'#searches');assert.equal(sharedStorage.has(onboardingHelpers.DRAFT_STORAGE_KEY),false);
  if(deliverStorageEvent){await secondWindowEvents.storage({type:'storage',key:onboardingHelpers.DRAFT_STORAGE_KEY,newValue:null});await settle();}
  assert.equal(secondDocument.getElementById('entity-form'),null);
  releaseLookup();const second=await secondPending;await settle();
  assert.equal(second.ctx.location.hash,'#searches');assert.match(second.document.getElementById('app').innerHTML,/class="sidebar"/);assert.doesNotMatch(second.document.getElementById('app').innerHTML,/onboarding-save-panel|id="entity-form"|id="hosted-auth-form"/);
  assert.equal(sharedStorage.has(onboardingHelpers.DRAFT_STORAGE_KEY),false);assert.equal(sharedStorage.get('otthonra.api'),'same-auth-session');assert.deepEqual(requests,[draft.creationRequestId],'Only the first tab posts; the late read cannot resurrect a cleared request');
 }
});


test('top and bottom wizard actions share validation, preserve manual type choice and submit only once',async()=>{
 for(const kind of ['search','property'])for(const guest of [false,true]){
  const draft=onboardingHelpers.createDraft(kind,{locationId:'city:Debrecen',locationIds:['city:Debrecen'],street:testStreetName(),houseNumber:'12'},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:true}});
  const t=await setup(guest?{hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}}:{});
  if(!guest){t.ui.openEditor(kind);await chooseLocation(t,'city:Debrecen');if(kind==='property'){t.document.getElementById('f-street').value=testStreetName(t);t.document.getElementById('f-houseNumber').value='12';}}
  const form=t.document.getElementById('entity-form'),html=t.document.html,calls=[],save=t.model.saveEntity;let release;
  t.model.saveEntity=async(...args)=>{calls.push(args);await new Promise(resolve=>{release=resolve;});return save(...args);};
  assert.equal(t.document.getElementById('editor-step-status'),null);assert.doesNotMatch(html,/Később folytatom|\d\. lépés a \d-ból/);
  if(kind==='search')assert.ok(html.includes('Nyugodtan add meg, hogy pontosan mit keresel. Nem zárunk ki találatokat csak azért, mert nem egyeznek pontosan az elképzeléseiddel.'));
  for(let step=0;step<6;step++){
   assert.equal(editorStep(t),step);assert.equal(t.document.getElementById('entity-form'),form);
   for(const suffix of ['', '-top']){assert.equal(t.document.getElementById('editor-back'+suffix).hidden,step===0);assert.equal(t.document.getElementById('editor-next'+suffix).hidden,step===5);assert.equal(t.document.getElementById('editor-save'+suffix).hidden,step!==5);assert.equal(t.document.getElementById('editor-save'+suffix).type,'submit');}
   if(step===editorTypeStep(t)){selectEditorType(t,'Lakás');assert.equal(editorStep(t),step);}
   if(step===3&&kind==='property')fillRequiredSellerAttributes(t);
   if(step===2){const required=t.document.getElementById(kind==='property'?'f-price':'f-maxPrice');required.value='';await editorAction(t,'editor-next-top');assert.equal(editorStep(t),2);assert.equal(t.document.activeElement.id,required.id);assert.equal(t.document.getElementById(required.id+'-validation-error'),null,'Normal inputs keep native feedback without an inline copy');assert.ok(required.validationMessage.trim());assert.ok(required.reportedValidity>0);assert.equal(required.lastInvalidEvent.defaultPrevented,false);assert.equal(required.getAttribute('aria-invalid'),'true');setEditorValues(t,kind==='property'?{price:'85',area:'65',wholeRooms:'2',halfRooms:'1'}:{maxPrice:'90',minArea:'40',minRooms:'2',maxRooms:''});}
   assert.equal(calls.length,0,'Neither topic navigation nor validation may save the entity');
   if(step<5)await editorAction(t,step%2?'editor-next':'editor-next-top');
  }
  await editorAction(t,'editor-back-top');assert.equal(editorStep(t),4);await editorAction(t,'editor-next');assert.equal(editorStep(t),5);
  submitEditor(t,t.document.getElementById('editor-save-top'));await settle();
  if(guest){assert.equal(t.ctx.location.hash,'#register');assert.equal(storedOnboarding(t).phase,'awaiting-auth');assert.equal(storedOnboarding(t).id,draft.id);assert.equal(calls.length,0,'Guest final navigation prepares authentication without creating an entity');}
  else{assert.equal(calls.length,1);await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(calls.length,1);assert.ok(t.document.getElementById('onboarding-save-panel'));assert.equal(storedOnboarding(t).phase,'saving');release();await settle();assert.equal(calls.length,1);const rows=t.model.getState()[kind==='property'?'properties':'searches'];assert.equal(rows.filter(row=>row.id===calls[0][2]||row.title===calls[0][1].title).length,1,'The two submit buttons must share one pending save');}
 }
});

test('existing profile top Save remains available on every topic and preserves hidden-topic values in one update',async()=>{
 for(const kind of ['search','property']){
  const initialRaw=accountFixture(raw=>{raw.searches.find(row=>row.id==='own-s1').financing='Saját megtakarítás';});
  const t=await setup({initialRaw}),collection=kind==='property'?'properties':'searches',before=t.model.getState(),original=before[collection][0];
  t.ui.openEditor(kind,original.id);const form=t.document.getElementById('entity-form'),calls=[],save=t.model.saveEntity;let release;
  t.model.saveEntity=async(...args)=>{calls.push(args);await new Promise(resolve=>{release=resolve;});return save(...args);};
  assert.equal(form.dataset.editing,'true');
  for(let step=0;step<6;step++){
   if(step)await editorAction(t,`editor-step-button-${step}`);
   assert.equal(editorStep(t),step);assert.equal(t.document.getElementById('editor-next-top').hidden,true);assert.equal(t.document.getElementById('editor-save-top').hidden,false);assert.equal(t.document.getElementById('editor-save-top').type,'submit');
   assert.equal(t.document.getElementById('editor-next').hidden,step===5);assert.equal(t.document.getElementById('editor-save').hidden,step!==5);
  }
  const description='Átdolgozott leírás, korábban megadott feltételek megtartásával.';setEditorValues(t,{description});await editorAction(t,'editor-step-button-3');
  const pending=submitEditor(t,t.document.getElementById('editor-save-top'));await settle();assert.equal(calls.length,1);assert.equal(calls[0][0],kind);assert.equal(calls[0][2],original.id);assert.equal(calls[0][1].description,description);assert.equal(editorStep(t),3,'Saving does not force a tour through the remaining topics');
  submitEditor(t,t.document.getElementById('editor-save-top'));await editorAction(t,'editor-next');assert.equal(calls.length,1,'Repeated Save and navigation cannot duplicate a pending write');assert.equal(editorStep(t),3);
  release();await pending;await settle();const after=t.model.getState(),saved=after[collection].find(row=>row.id===original.id);
  assert.equal(after[collection].length,before[collection].length);assert.equal(saved.description,description);assert.equal(saved.title,original.title);assert.equal(saved.type,original.type);assert.equal(after.credits,before.credits);
  const retained=kind==='property'?['price','area','rooms','wholeRooms','halfRooms','condition','building','images','addressDetails']:['locationIds','maxPrice','minArea','minRooms','financing'];
  for(const name of retained)assert.deepEqual(saved[name],original[name],`${kind} ${name} survives an update from another topic`);
  assert.equal(t.document.getElementById('entity-form'),null);assert.doesNotMatch(t.document.getElementById('modal-root').innerHTML,/Elkészült a keresésed/,'An edit never opens the creation prompt');
 }
});

test('existing profile early Save reveals an invalid hidden topic without writing or losing other edits',async()=>{
 for(const kind of ['search','property']){
  const t=await setup(),collection=kind==='property'?'properties':'searches',original=t.model.getState()[collection][0],calls=[];
  t.ui.openEditor(kind,original.id);t.model.saveEntity=async(...args)=>{calls.push(args);throw new Error('Invalid form must not be posted');};
  await editorAction(t,'editor-step-button-2');const required=t.document.getElementById(kind==='property'?'f-price':'f-maxPrice');required.value='';
  setEditorValues(t,{description:'A megőrzendő, még el nem mentett leírás.'});await editorAction(t,'editor-step-button-0');assert.equal(editorStep(t),0);
  await submitEditor(t,t.document.getElementById('editor-save-top'));await settle();
  assert.equal(calls.length,0);assert.equal(editorStep(t),2);assert.equal(t.document.activeElement.id,required.id);assert.equal(t.document.getElementById('f-description').value,'A megőrzendő, még el nem mentett leírás.');assert.equal(t.document.getElementById('editor-save-top').hidden,false);
 }
});

test('retired shared garden never appears in legacy criteria summaries, editor controls or candidate comparisons',async()=>{
 for(const kind of ['property','search']){
  const raw=configuredCriteriaRaw(kind),row=raw[kind==='property'?'properties':'searches'].find(item=>item.id===(kind==='property'?'own-p1':'own-s1'));row.sharedGarden=true;row.privateGarden=true;
  const t=await setup({initialRaw:raw});await t.click({action:'edit-active'});
  let html=t.document.getElementById('app').innerHTML;assert.doesNotMatch(html,/data-summary-field="sharedGarden"|Közös használatú kert/);assert.match(html,/saját kert/i);
  await t.click({action:'edit-criteria',kind,id:row.id});html=t.document.getElementById('app').innerHTML;assert.equal(t.document.getElementById('f-sharedGarden'),null);assert.ok(t.document.getElementById('f-privateGarden'));assert.doesNotMatch(html,/name="sharedGarden"|Közös használatú kert/);
  const details=[{key:'sharedGarden',label:'RETIRED-GARDEN-ONLY',expected:'Régi kötelező kert',actual:'Ismeretlen',matches:false},{key:'airConditioning',label:'Légkondi',expected:'Szükséges',actual:'Van',matches:true}];
  const comparison=t.ui.matchingTags({kind,matchDetails:details});assert.doesNotMatch(comparison,/RETIRED-GARDEN-ONLY|Régi kötelező kert|data-criterion="sharedGarden"/);assert.match(comparison,/Légkondi|légkondi/);
 }
});

test('readonly search room counters cycle through unbounded and whole-room values and preserve drafts and owner saves',async()=>{
 for(const guest of [false,true]){
  const draft=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('search',{type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40,minRooms:null,maxRooms:null},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:true,completedSteps:[0,1]}}),{step:2});
  const raw=configuredCriteriaRaw('search');Object.assign(raw.searches.find(item=>item.id==='own-s1'),{minRooms:null,maxRooms:null});
  const t=await setup(guest?{hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}}:{initialRaw:raw});
  if(!guest){t.ui.openEditor('search','own-s1');await advanceEditor(t,2);}
  const pressRoom=async(name,direction)=>{const button=t.document.getElementById(`f-${name}-${direction}`);assert.ok(button);if(!button.disabled)await editorAction(t,button.id);};
  for(const name of ['minRooms','maxRooms']){
   const input=t.document.getElementById('f-'+name),readout=t.document.getElementById('f-'+name+'-value'),up=t.document.getElementById('f-'+name+'-up'),down=t.document.getElementById('f-'+name+'-down');
   assert.equal(input.type,'hidden','A room limit is never an editable text/number input');assert.equal(input.name,name);assert.equal(readout.tagName,'OUTPUT');assert.match(readout.textContent,new RegExp(name==='minRooms'?'Nincs minimum':'Nincs maximum'));assert.equal(up.type,'button');assert.equal(down.type,'button');
   const positions=[down.id,readout.id,up.id].map(id=>t.document.html.indexOf(`id="${id}"`));assert.deepEqual(positions,[...positions].sort((a,b)=>a-b),'The minus, value and plus controls follow the expected reading order');
   await pressRoom(name,'down');assert.equal(input.value,'','A downward action preserves an unbounded limit');
   await pressRoom(name,'up');assert.equal(Number(input.value),1,'The first explicitly selected room count is one');
   await pressRoom(name,'up');assert.equal(Number(input.value),2);assert.match(readout.textContent,/2/);assert.match(up.getAttribute('aria-label'),/egy szobával/);
   await pressRoom(name,'down');assert.equal(Number(input.value),1);await pressRoom(name,'down');assert.equal(input.value,'','Decreasing below one restores an unbounded limit');assert.match(readout.textContent,new RegExp(name==='minRooms'?'Nincs minimum':'Nincs maximum'));assert.equal(editorStep(t),2,'Room controls never submit or navigate');
  }
  for(let count=0;count<5;count++)await pressRoom('minRooms','up');
  for(let count=0;count<4;count++)await pressRoom('maxRooms','up');
  assert.equal(Number(t.document.getElementById('f-minRooms').value),5);assert.equal(Number(t.document.getElementById('f-maxRooms').value),4);
  await editorAction(t,'editor-next-top');assert.equal(editorStep(t),2,'The independently adjustable room limits must still form a valid range');assert.ok(t.document.getElementById('room-bounds-error').textContent);assert.equal(t.document.activeElement.id,'room-bounds-error','Invalid hidden values focus their visible explanation');
  for(let count=0;count<3;count++)await pressRoom('maxRooms','up');await pressRoom('minRooms','down');
  const min=t.document.getElementById('f-minRooms'),max=t.document.getElementById('f-maxRooms');assert.equal(Number(min.value),4);assert.equal(Number(max.value),7);
  if(guest){assert.equal(Number(storedOnboarding(t).data.minRooms),4);assert.equal(Number(storedOnboarding(t).data.maxRooms),7);}
  await advanceEditor(t,5);submitEditor(t,t.document.getElementById('editor-save-top'));await settle();
  let saved=guest?storedOnboarding(t).data:t.model.getState().searches.find(row=>row.id==='own-s1');assert.equal(Number(saved.minRooms),4);assert.equal(Number(saved.maxRooms),7);
  if(guest){await t.click({action:'onboarding-edit'});await editorAction(t,'editor-step-button-2');}else{t.ui.openEditor('search','own-s1');await advanceEditor(t,2);}
  for(const name of ['minRooms','maxRooms']){const input=t.document.getElementById('f-'+name);for(let count=0;input.value!==''&&count<20;count++)await pressRoom(name,'down');assert.equal(input.value,'');}
  await advanceEditor(t,5);submitEditor(t);await settle();saved=guest?storedOnboarding(t).data:t.model.getState().searches.find(row=>row.id==='own-s1');assert.equal(saved.minRooms,null);assert.equal(saved.maxRooms,null,'Returning either counter to its unbounded state persists a null limit');
 }
});

test('move-in illustrations are optional single choices whose explicit clearing survives guest and owner saves',async()=>{
 for(const guest of [false,true]){
  const data={title:'Költözési elképzelés',type:'Lakás',locationIds:['city:Debrecen'],maxPrice:90,minArea:40,minRooms:null,maxRooms:null,moveIn:''};
  const draft=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('search',data,{editor:{locations:[getLocation('city:Debrecen')],completedSteps:[0,1,2,3,4]}}),{step:5});
  const raw=configuredCriteriaRaw('search');Object.assign(raw.searches.find(item=>item.id==='own-s1'),{moveIn:''});
  const t=await setup(guest?{hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}}:{initialRaw:raw});
  if(!guest){t.ui.openEditor('search','own-s1');await advanceEditor(t,5);}
  const input=t.document.getElementById('f-moveIn');assert.equal(input.type,'hidden');assert.equal(input.value,'','An optional move-in value is not silently filled with a default');
  assert.equal(t.document.querySelector('#f-moveIn').tagName,'INPUT');
  const options=Array.from({length:4},(_value,index)=>illustratedAttribute(t,'moveIn',index));assert.equal(new Set(options.map(option=>option.getAttribute('data-attribute-value'))).size,4);
  for(const option of options)assert.equal(option.getAttribute('aria-pressed'),'false');
  clickIllustrated(t,'moveIn',0);assert.equal(input.value,options[0].getAttribute('data-attribute-value'));assert.equal(options[0].getAttribute('aria-pressed'),'true');
  clickIllustrated(t,'moveIn',1);assert.equal(input.value,options[1].getAttribute('data-attribute-value'));assert.equal(options[0].getAttribute('aria-pressed'),'false');assert.equal(options[1].getAttribute('aria-pressed'),'true');
  clickIllustrated(t,'moveIn',1);assert.equal(input.value,'');assert.equal(options[1].getAttribute('aria-pressed'),'false');assert.equal(editorStep(t),5,'Choosing or clearing a move-in preference does not submit');
  if(guest)assert.equal(storedOnboarding(t).data.moveIn,'');
  submitEditor(t);await settle();const saved=guest?storedOnboarding(t).data:t.model.getState().searches.find(row=>row.id==='own-s1');assert.ok(saved.moveIn==null||saved.moveIn==='','A deselected preference remains unbounded after saving');
  if(guest){await t.click({action:'onboarding-edit'});await advanceEditor(t,5);}else{t.ui.openEditor('search','own-s1');await advanceEditor(t,5);}
  assert.equal(t.document.getElementById('f-moveIn').value,'');
 }
});

test('description contacts warn and block both wizard paths until corrected without changing private profile contacts',async()=>{
 for(const kind of ['property','search'])for(const guest of [false,true]){
  const data={title:'Leírás ellenőrzése',type:'Lakás',locationId:'city:Debrecen',locationIds:['city:Debrecen'],street:testStreetName(),houseNumber:'12',price:85,area:65,wholeRooms:2,halfRooms:1,rooms:2.5,maxPrice:90,minArea:40,minRooms:null,maxRooms:null,...(kind==='property'?{condition:'Jó',floor:1,buildingFloors:3}:{}),description:'Világos, csendes otthon.'};
  const draft=onboardingHelpers.updateDraft(onboardingHelpers.createDraft(kind,data,{editor:{locations:[getLocation('city:Debrecen')],completedSteps:[0,1,2,3,4]}}),{step:5});
  const t=await setup(guest?{hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}}:{});
  if(!guest){t.ui.openEditor(kind,kind==='property'?'own-p1':'own-s1');await advanceEditor(t,5);}
  const description=t.document.getElementById('f-description'),warning=t.document.getElementById('description-contact-warning');assert.ok(warning);assert.equal(warning.getAttribute('role'),'alert');assert.match(description.getAttribute('aria-describedby'),/description-contact-warning/);
  const requests=[],save=t.model.saveEntity;t.model.saveEntity=async(...args)=>{requests.push(args);return save(...args);};
  const inputText=value=>{description.value=value;description.handlers.input?.({target:description,currentTarget:description,inputType:'insertText'});t.document.getElementById('entity-form').handlers.input?.({target:description,currentTarget:t.document.getElementById('entity-form'),inputType:'insertText'});};
  for(const bad of ['Hívj a +36 30 123 4567 számon.','Hívj: nulla hat harminc egy kettő három négy öt hat hét.','Írj ide: peter kukac pelda pont hu.']){
   inputText(bad);assert.equal(warning.hidden,false);assert.match(warning.textContent,/Elérhetőséget nem adhatsz meg a leírásban/);assert.equal(description.checkValidity(),false);
   submitEditor(t,t.document.getElementById('editor-save-top'));await settle();assert.equal(editorStep(t),5);assert.ok(t.document.getElementById('entity-form'));assert.equal(requests.length,0,'A contact-bearing description must never reach an entity write');if(guest)assert.equal(storedOnboarding(t).phase,'editing');
  }
  const corrected='Világos, csendes otthont keresünk, 65 négyzetméterrel és két szobával.';inputText(corrected);assert.equal(warning.hidden,true);assert.equal(description.validationMessage,'');assert.equal(description.checkValidity(),true);
  submitEditor(t);await settle();
  if(guest){assert.equal(storedOnboarding(t).phase,'awaiting-auth');assert.equal(storedOnboarding(t).data.description,corrected);assert.equal(requests.length,0);}else{assert.equal(requests.length,1);assert.equal(t.model.getState()[kind==='property'?'properties':'searches'].find(row=>row.id===(kind==='property'?'own-p1':'own-s1')).description,corrected);}
 }
});

test('mandatory form fields have stars while optional labels and dynamic house fields remain accurate',async()=>{
 for(const kind of ['property','search'])for(const guest of [false,true]){
  const draft=onboardingHelpers.createDraft(kind,{type:'Lakás',locationId:'city:Debrecen',locationIds:['city:Debrecen'],street:testStreetName(),houseNumber:'12',maxPrice:90,minArea:40},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:true}});
  const t=await setup(guest?{hosted:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}}:{});
  if(!guest)t.ui.openEditor(kind,kind==='property'?'own-p1':'own-s1');
  const form=t.document.getElementById('entity-form');
  for(const id of ['location-input','f-type',...(kind==='property'?['f-street','f-houseNumber','f-price','f-area','f-wholeRooms','f-condition','f-floor','f-buildingFloors']:['f-maxPrice','f-minArea'])]){
   const marker=t.document.getElementById('required-'+id);assert.ok(marker,`Required ${id} needs a visible marker`);assert.equal(marker.hidden,false,id);assert.equal(marker.getAttribute('aria-hidden'),'true');assert.equal(form.contains(marker),true);
  }
  for(const id of ['f-title','f-description',...(kind==='property'?['f-postalCode','f-halfRooms']:['f-minPrice','f-maxArea','f-minRooms','f-maxRooms'])]){const marker=t.document.getElementById('required-'+id);assert.ok(!marker||marker.hidden,`Optional ${id} must not show a required star`);}
  assert.doesNotMatch(t.document.html,/\(opcionális\)/i,'Optional fields need no repetitive optional suffix');
  if(kind==='property'){
   const lot=t.document.getElementById('f-lotArea'),marker=t.document.getElementById('required-f-lotArea');assert.ok(marker);assert.equal(lot.required,false);assert.equal(marker.hidden,true);
   await editorAction(t,'editor-step-button-1');chooseEditorType(t,'Ház');assert.equal(lot.required,true);assert.equal(lot.disabled,false);assert.equal(marker.hidden,false,'Choosing a house shows the mandatory plot marker');
   chooseEditorType(t,'Lakás');assert.equal(lot.required,false);assert.equal(lot.disabled,true);assert.equal(marker.hidden,true,'Leaving house type removes the obsolete mandatory marker');
  }else{
   assert.ok(t.document.html.includes('Keresés címe (ez fog megjelenni az ingatlan-tulajdonosoknak)'));
   const comfort=t.document.getElementById('editor-step-4');assert.ok(comfort);for(const caption of ['Erkély','Légkondi','Saját kert'])assert.ok(t.document.html.includes(caption),caption);
   assert.match(t.document.html,/<h3\b[^>]*>Kényelem<\/h3>/);
  }
 }
});

test('legacy fractional search room limits round upward before editing and save as whole rooms',async()=>{
 const raw=configuredCriteriaRaw('search');Object.assign(raw.searches.find(row=>row.id==='own-s1'),{minRooms:.5,maxRooms:.5});
 const t=await setup({initialRaw:raw});t.ui.openEditor('search','own-s1');await advanceEditor(t,2);
 for(const name of ['minRooms','maxRooms'])assert.equal(Number(t.document.getElementById('f-'+name).value),1,'Legacy fractional search bounds are rounded upward before editing');
 await advanceEditor(t,5);submitEditor(t);await settle();let saved=t.model.getState().searches.find(row=>row.id==='own-s1');assert.equal(saved.minRooms,1);assert.equal(saved.maxRooms,1);
 t.ui.openEditor('search','own-s1');await advanceEditor(t,2);
 for(const name of ['minRooms','maxRooms']){await editorAction(t,`f-${name}-up`);assert.equal(Number(t.document.getElementById('f-'+name).value),2);await editorAction(t,`f-${name}-down`);assert.equal(Number(t.document.getElementById('f-'+name).value),1);await editorAction(t,`f-${name}-down`);assert.equal(t.document.getElementById('f-'+name).value,'');}
 await advanceEditor(t,5);submitEditor(t);await settle();saved=t.model.getState().searches.find(row=>row.id==='own-s1');assert.equal(saved.minRooms,null);assert.equal(saved.maxRooms,null);
});


test('seller address stays hidden before a city and both selected city and street reopen through edit controls',async()=>{
 const t=await setup();t.ui.openEditor('property');
 const address=t.document.getElementById('property-address-fields'),street=t.document.getElementById('f-street'),number=t.document.getElementById('f-houseNumber');
 assert.equal(t.document.getElementById('f-hideStreet').checked,false);assert.equal(t.document.getElementById('f-hideHouseNumber').checked,false);assert.equal(t.document.getElementById('house-number-visibility').hidden,false);assert.equal(address.hidden,true);assert.equal(street.type,'search');assert.match(t.document.html,/Milyen ingatlanod van\?/);assert.equal(t.document.getElementById('street-help'),null);
 await editorAction(t,'editor-next');assert.equal(editorStep(t),0,'A missing canonical city cannot advance to the next topic');
 await chooseLocation(t,'city:Debrecen');assert.equal(address.hidden,false);assert.equal(t.document.getElementById('property-location-query').hidden,true);
 street.value='Szabadon megadott köz';inputEvent(t,street);number.value='12/A';
 t.document.handlers.focusin({target:number});
 assert.equal(t.document.getElementById('property-street-query').hidden,true);assert.equal(t.document.getElementById('property-street-selected').hidden,false);
 const edit=t.document.getElementById('property-street-edit');assert.ok(edit);assert.match(edit.getAttribute('aria-label'),/Szabadon megadott köz.*szerkesztése/);
 t.document.getElementById('street-picker').handlers.click({target:{closest:selector=>selector==='#property-street-edit'?edit:null}});
 assert.equal(t.document.getElementById('property-street-query').hidden,false);assert.equal(t.document.activeElement.id,'f-street');assert.equal(street.value,'Szabadon megadott köz');
 await chooseLocation(t,'city:Nyíregyháza');assert.equal(street.value,'','A newly selected city requires a new street');assert.equal(t.document.getElementById('f-postalCode').value,'');assert.equal(t.document.getElementById('property-street-query').hidden,false);assert.equal(t.document.getElementById('property-street-edit'),null);
 assert.equal(number.value,'12/A','The user can retain the independently entered house number');
});

test('seller location collapses to an editable city name and nested address privacy never exposes a hidden house number',async()=>{
 const raw=configuredCriteriaRaw('property'),original=raw.properties.find(item=>item.id==='own-p1');original.hideStreet=true;original.hideHouseNumber=true;
 const t=await setup({initialRaw:raw});t.ui.openEditor('property','own-p1');
 const form=t.document.getElementById('entity-form'),query=t.document.getElementById('property-location-query'),chips=t.document.getElementById('location-chips'),edit=t.document.getElementById('property-location-edit');
 assert.equal(query.hidden,true);assert.ok(edit);assert.match(edit.getAttribute('aria-label'),/Budapest V.*szerkesztése/);assert.equal(t.document.getElementById('f-postalCode').type,'hidden');assert.doesNotMatch(t.document.html,/<label[^>]*for="f-postalCode"/);
 const streetBefore=t.document.getElementById('f-street').value;chips.handlers.click({target:{closest:selector=>selector==='#property-location-edit'?edit:null}});assert.equal(query.hidden,false);assert.equal(t.document.activeElement.id,'location-input');assert.equal(t.document.getElementById('f-street').value,streetBefore,'Entering location editing does not erase the verified street');
 t.document.handlers.pointerdown({target:t.document.getElementById('toast')});assert.equal(query.hidden,true,'Leaving an empty location editor restores the selected city');
 const hideStreet=t.document.getElementById('f-hideStreet'),hideHouse=t.document.getElementById('f-hideHouseNumber');assert.equal(hideStreet.checked,true);assert.equal(hideHouse.checked,true);assert.equal(hideHouse.disabled,false);
 changeChoice(t,hideStreet,false);assert.equal(hideHouse.disabled,false);assert.equal(hideHouse.checked,true,'Showing a street preserves the separately hidden house number');changeChoice(t,hideHouse,false);assert.equal(hideHouse.checked,false);
 changeChoice(t,hideStreet,true);assert.equal(hideHouse.checked,true);assert.equal(hideHouse.disabled,false);await advanceEditor(t,5);submitEditor(t);await settle();
 const saved=t.model.getState().properties.find(item=>item.id==='own-p1');assert.equal(saved.hideStreet,true);assert.equal(saved.hideHouseNumber,true);assert.equal(saved.addressDetails?.postalCode??saved.postalCode,'1051','Removing the visible postcode field preserves an unchanged existing value');
 assert.notEqual(t.document.getElementById('entity-form'),form);
});

test('changing only the house number invalidates the invisible postcode and reverting preserves the verified address',async()=>{
 const t=await setup({initialRaw:configuredCriteriaRaw('property')});t.ui.openEditor('property','own-p1');
 const number=t.document.getElementById('f-houseNumber'),postal=t.document.getElementById('f-postalCode'),before=number.value;
 assert.equal(postal.value,'1051');assert.equal(postal.type,'hidden');
 number.value=before+'B';inputEvent(t,number);assert.equal(postal.value,'','A stale postcode must not constrain a different house on a multi-postcode street');
 number.value=before;inputEvent(t,number);assert.equal(postal.value,'1051','Reverting the address preserves its existing verified metadata');
 number.value='83';inputEvent(t,number);await advanceEditor(t,5);submitEditor(t);await settle();
 const saved=t.model.getState().properties.find(row=>row.id==='own-p1');assert.equal(saved.houseNumber??saved.addressDetails?.houseNumber,'83');assert.equal(saved.postalCode??saved.addressDetails?.postalCode??'','');
});

test('seller illustrated amenities cycle through yes, no and unspecified on actual saves',async()=>{
 const t=await setup({initialRaw:configuredCriteriaRaw('property')});t.ui.openEditor('property','own-p1');await advanceEditor(t,4);
 const names=['balcony','airConditioning','privateGarden','insulated','solarPanels'];
 for(const name of names){const input=t.document.getElementById('f-'+name),radios=t.document.getElementById('entity-form').querySelectorAll('input').filter(control=>control.type==='radio'&&control.name===name);assert.equal(input.type,'hidden');assert.equal(input.name,name);assert.deepEqual(radios,[]);for(const value of ['true','false','']){chooseOptionalCard(t,name,value);assert.equal(input.value,value);assert.equal(t.document.getElementById('amenity-cycle-'+name).dataset.state,value||'unknown');}}
 await advanceEditor(t,5);submitEditor(t);await settle();let property=t.model.getState().properties.find(item=>item.id==='own-p1');for(const name of names)assert.equal(property[name],null,`${name} remains unspecified after selecting Nincs megadva`);
 t.ui.openEditor('property','own-p1');await advanceEditor(t,4);for(const [index,name] of names.entries())chooseOptionalCard(t,name,index%2?'false':'true');await advanceEditor(t,5);submitEditor(t);await settle();property=t.model.getState().properties.find(item=>item.id==='own-p1');for(const [index,name] of names.entries())assert.equal(property[name],index%2===0,`${name} preserves its explicit illustrated state`);
});

test('energy sliders preserve legacy certificate text until changed and search minimum follows the official twelve grades',async()=>{
 const t=await setup({initialRaw:configuredCriteriaRaw('property')});t.ui.openEditor('property','own-p1');await advanceEditor(t,4);
 const input=t.document.getElementById('f-energyRating'),slider=t.document.getElementById('f-energyRating-slider'),scheme=t.document.getElementById('f-energyRatingScheme');assert.equal(input.value,'BB');assert.equal(slider.value,'0');assert.equal(scheme.value,'');assert.equal(slider.type,'range');assert.equal(slider.getAttribute('max'),'12');assert.match(t.document.html,/id="energyRating-legacy"[^>]*>Korábban megadott érték/);
 assert.deepEqual(energyRatingHelpers.ENERGY_SLIDER_OPTIONS.map(entry=>entry.value),['','I','H','G','F','E','D','C','B','A','A+','A++','A+++']);chooseEnergy(t,'energyRating','A++');assert.equal(input.value,'A++');assert.equal(scheme.value,'2023');assert.equal(slider.getAttribute('aria-valuetext'),'A++');assert.equal(t.document.getElementById('energyRating-legacy').hidden,true);
 await advanceEditor(t,5);submitEditor(t);await settle();let property=t.model.getState().properties.find(item=>item.id==='own-p1');assert.equal(property.energyRating,'A++');assert.equal(property.energyRatingScheme,'2023');
 t.ui.openEditor('property','own-p1');await advanceEditor(t,4);chooseEnergy(t,'energyRating','');await advanceEditor(t,5);submitEditor(t);await settle();property=t.model.getState().properties.find(item=>item.id==='own-p1');assert.equal(property.energyRating,'');assert.equal(property.energyRatingScheme,'');
 t.ui.openEditor('search','own-s1');await advanceEditor(t,4);assert.ok(t.document.html.indexOf('id="heatingTypes-group"')<t.document.html.indexOf('id="minEnergyRating-group"'));chooseEnergy(t,'minEnergyRating','C');await advanceEditor(t,5);submitEditor(t);await settle();assert.equal(t.model.getState().searches.find(item=>item.id==='own-s1').minEnergyRating,'C');
});

test('attic requirements and approximate construction years survive backtracking while a legacy unknown upper floor stays imprecise',async()=>{
 const raw=configuredCriteriaRaw('property');Object.assign(raw.properties.find(item=>item.id==='own-p1'),{floor:9,buildingFloors:12,floorIsUpperRange:true,isAttic:null});
 const t=await setup({initialRaw:raw});t.ui.openEditor('property','own-p1');await advanceEditor(t,3);
 const cards=t.document.getElementById('entity-form').querySelectorAll('button');assert.equal(cards.find(button=>button.dataset.buildingNumberValue==='legacy-upper').getAttribute('aria-pressed'),'true');
 changeChoice(t,t.document.getElementById('f-isAttic'),true);chooseConstructionYear(t,new Date().getUTCFullYear()-5);await editorAction(t,'editor-back');await advanceEditor(t,3);assert.equal(t.document.getElementById('f-isAttic').checked,true);assert.equal(t.document.getElementById('f-constructionYear').value,String(new Date().getUTCFullYear()-5));await advanceEditor(t,5);submitEditor(t);await settle();
 const property=t.model.getState().properties.find(item=>item.id==='own-p1');assert.equal(property.floor,9);assert.equal(property.floorIsUpperRange,true);assert.equal(property.isAttic,true);assert.equal(property.constructionYear,new Date().getUTCFullYear()-5);assert.equal(property.constructionYearExact,false);
 t.ui.openEditor('search','own-s1');await advanceEditor(t,3);changeChoice(t,t.document.getElementById('f-atticOnly'),true);assert.equal(t.document.getElementById('f-atticExclude').checked,false);await advanceEditor(t,5);submitEditor(t);await settle();assert.equal(t.model.getState().searches.find(item=>item.id==='own-s1').atticPreference,'only');
 t.ui.openEditor('search','own-s1');await advanceEditor(t,3);changeChoice(t,t.document.getElementById('f-atticExclude'),true);assert.equal(t.document.getElementById('f-atticOnly').checked,false);await advanceEditor(t,5);submitEditor(t);await settle();assert.equal(t.model.getState().searches.find(item=>item.id==='own-s1').atticPreference,'exclude');
});

test('anonymous full listing routes show public facts and images without leaking hidden address or private contact metadata',async()=>{
 const key=publicSourceKey('property','c'),calls=[],detail={kind:'property',sourceKey:key,title:'Fényes kertkapcsolatos lakás',ownerFirstName:'Réka',ownerAccountType:'private',listing:{title:'Fényes kertkapcsolatos lakás',type:'Lakás',city:'Debrecen',price:85,area:63,rooms:2.5,wholeRooms:2,halfRooms:1,floor:.5,buildingFloors:2,isAttic:false,energyRating:'B',energyRatingScheme:'2023',airConditioning:true,balcony:null,privateGarden:true,hideStreet:true,hideHouseNumber:true,street:'PRIVATE-STREET',houseNumber:'PRIVATE-HOUSE',latitude:47.000123,longitude:21.000123,ownerEmail:'PRIVATE-CONTACT@example.test',description:'Világos <kert> & tágas szobák.',images:['https://example.test/otthon-1.jpg','https://example.test/otthon-2.jpg']}};
 const t=await setup({hosted:true,hash:'#listing/property/'+key,fetchPublicListing:async(...args)=>{calls.push(args);return detail;}}),html=t.document.getElementById('app').innerHTML;
 assert.deepEqual(calls.map(([kind,source])=>[kind,source]),[['property',key]]);assert.equal(t.getSelectedModel(),null);assert.match(html,/Fényes kertkapcsolatos lakás/);assert.match(html,/Réka/);assert.match(html,/example.test\/otthon-1.jpg/);assert.match(html,/example.test\/otthon-2.jpg/);assert.match(html,/Magasföldszint|Energetikai tanúsítvány/);assert.match(html,/Világos &lt;kert&gt; &amp; tágas szobák/);assert.match(html,/Ilyen otthont keresek/);assert.doesNotMatch(html,/PRIVATE-|47\.000123|21\.000123|<kert>|sidebar|hosted-auth-form/);
 assert.match(html,/data-action="public-listing-contact-info"/);await t.click({action:'public-listing-contact-info'});const popup=t.document.getElementById('modal-root').innerHTML;
 assert.match(popup,/Réka/);assert.match(popup,/Magánszemély/);assert.ok(popup.includes('Réka elérhetőségei jelenleg rejtve vannak. Ha fel szeretnéd venni vele a kapcsolatot, küldj neki egy kapcsolatfelvételi kérelmet, vagy ha már kaptál tőle ilyet, fogadd azt el.'));assert.doesNotMatch(popup,/PRIVATE-|mailto:|tel:|public-listing-open-chat/);assert.equal(calls.length,1,'Anonymous identity dialog never fetches private contacts');assert.equal(t.ctx.location.hash,'#listing/property/'+key);await t.click({action:'close'});assert.equal(t.document.getElementById('modal-root').innerHTML,'');
 await t.click({action:'public-listing-contact-info',ownerName:'Réka <img src=x onerror=alert(1)>',ownerKind:'property',ownerKey:key});const escaped=t.document.getElementById('modal-root').innerHTML;assert.ok(escaped.includes('Réka &lt;img src=x onerror=alert(1)&gt; elérhetőségei jelenleg rejtve vannak.'));assert.doesNotMatch(escaped,/<img src=x/,'Names inside the privacy sentence remain plain text');assert.equal(calls.length,1);await t.click({action:'close'});
 const missing=await setup({hosted:true,hash:'#listing/property/'+key});assert.match(missing.document.getElementById('app').innerHTML,/Ez a hirdetés már nem elérhető/);assert.equal(missing.document.getElementById('hosted-auth-form'),null);
});

test('a late public listing read cannot replace registration after navigation',async()=>{
 const key=publicSourceKey('property','d');let resolveRead;const pending=new Promise(resolve=>{resolveRead=resolve;}),t=await setup({hosted:true,hash:'#landing',fetchPublicListing:()=>pending});
 t.ctx.location.hash='#listing/property/'+key;const read=t.ui.render();await settle();assert.match(t.document.getElementById('app').innerHTML,/Betöltjük a hirdetést/);
 await t.click({action:'auth-mode',mode:'register'});assert.ok(t.document.getElementById('hosted-auth-form'));const identity=t.document.getElementById('f-name');identity.value='Megőrzött név';
 resolveRead({kind:'property',sourceKey:key,title:'LATE-PUBLIC-CARD',listing:{type:'Lakás',price:10,area:20,description:'Kései nyilvános válasz'}});await read;await settle();assert.equal(t.ctx.location.hash,'#register');assert.equal(t.document.getElementById('f-name'),identity);assert.equal(identity.value,'Megőrzött név');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/LATE-PUBLIC-CARD|Kései nyilvános/);
});

test('a public search can seed either a full matching search draft or a distinct property draft without replacing a same-source edit',async()=>{
 const key=publicSourceKey('search','e'),detail={kind:'search',sourceKey:key,title:'Csendes házat keresek',ownerFirstName:'Péter',ownerAccountType:'private',listing:{type:'Ház',city:'Debrecen',maxPrice:120,minArea:80,minRooms:3,minEnergyRating:'C'},clonePrefill:{locations:[getLocation('city:Debrecen')],type:'Ház',minPrice:null,maxPrice:120,minArea:80,maxArea:null,minRooms:3,maxRooms:null,conditions:['Jó'],heatingTypes:['Hőszivattyú'],minEnergyRating:'C',description:'Csendes kertet és világos szobákat szeretnék.',moveIn:'Azonnal'},prefill:{locations:[getLocation('city:Debrecen')],type:'Ház',maxPrice:120,minArea:80,minRooms:3,conditions:['Jó']}};
 const t=await setup({hosted:true,hash:'#listing/search/'+key,fetchPublicListing:async()=>detail});let html=t.document.getElementById('app').innerHTML;assert.match(html,/Ilyen ingatlanom van/);assert.match(html,/Én is ilyet keresek/);
 await t.click({action:'onboarding-copy-search',source:key});let draft=storedOnboarding(t);assert.equal(draft.kind,'search');assert.equal(Number(draft.data.maxPrice),120);assert.equal(Number(draft.data.minArea),80);assert.equal(Number(draft.data.minRooms),3);assert.equal(draft.data.minEnergyRating,'C');assert.deepEqual([...draft.data.heatingTypes],['Hőszivattyú']);assert.equal(draft.data.description,'');assert.equal(draft.data.hideMaxPrice,false);assert.equal(draft.data.publicMaxPrice,null);assert.deepEqual(draft.origin,onboardingHelpers.originFromSearchCopy(key));
 const identity=draft.id;t.document.getElementById('f-maxPrice').value='135';formInputEvent(t,t.document.getElementById('f-maxPrice'),'input');assert.equal(storedOnboarding(t).data.maxPrice,'135');
 t.ctx.location.hash='#listing/search/'+key;await t.ui.render();await t.click({action:'onboarding-copy-search',source:key});draft=storedOnboarding(t);assert.equal(draft.id,identity);assert.equal(draft.data.maxPrice,'135');
 t.ctx.location.hash='#listing/search/'+key;await t.ui.render();await beginNewListingDraft(t,{action:'onboarding-start',kind:'property',source:key});draft=storedOnboarding(t);assert.equal(draft.kind,'property');assert.notEqual(draft.id,identity);assert.equal(draft.data.type,'Ház');assert.ok(draft.data.price==null||draft.data.price==='','A ranged search cannot invent an exact seller price');assert.deepEqual(draft.origin,onboardingHelpers.originFromListing('search',key));
});

test('adapted public floor-or-attic criteria stay unknown throughout seller draft autosave and completion until explicitly chosen',async()=>{
 const key=publicSourceKey('search','d'),city=getLocation('city:Debrecen'),criteria={locations:[city],type:'Lakás',minPrice:50000000,maxPrice:70000000,minArea:45,maxArea:90,minRooms:2,maxRooms:4,floors:[0.5,2],atticPreference:'only',conditions:['Jó','Új/felújított'],buildings:['Tégla'],heatingTypes:['Hőszivattyú']};
 const previous={fetch:globalThis.fetch,config:globalThis.OTTHONRA_CONFIG,location:globalThis.location};let detail;
 try{
  globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://public-fixture.example'};
  globalThis.fetch=async(url,options)=>{assert.equal(new URL(url).pathname,'/api/public/listings/search/'+key);assert.equal(options.headers.Authorization,undefined);return{ok:true,status:200,text:async()=>JSON.stringify({kind:'search',key,sourceKey:key,title:'Emeleten vagy tetőtérben keresünk',listing:{...criteria,locations:[city.label]},prefill:criteria})};};
  detail=await fetchApiPublicListing('search',key);
 }finally{globalThis.fetch=previous.fetch;globalThis.OTTHONRA_CONFIG=previous.config;globalThis.location=previous.location;}
 assert.deepEqual(detail.prefill.floors,[0.5,2]);assert.equal(detail.prefill.atticPreference,'only');
 const seed=onboardingHelpers.prefillFromTeaser('property',detail);assert.equal(seed.floor,undefined);assert.equal(seed.isAttic,undefined);
 const t=await setup({hosted:true,hash:'#listing/search/'+key,fetchPublicListing:async()=>detail});await beginNewListingDraft(t,{action:'onboarding-start',kind:'property',source:key});
 assert.equal(storedOnboarding(t).data.isAttic,null,'Initial wizard autosave must preserve ambiguous attic state');assert.equal(t.document.getElementById('f-isAttic').checked,false);assert.equal(t.document.getElementById('f-floor').value,'');
 setEditorValues(t,{street:testStreetName(t),houseNumber:'12',price:'65',area:'60',wholeRooms:'2',halfRooms:''});await advanceEditor(t,3);await editorAction(t,'editor-next');assert.equal(editorStep(t),3,'Ambiguous inferred attributes cannot bypass required seller facts');assert.equal(t.document.getElementById('f-floor').value,'');fillRequiredSellerAttributes(t,{condition:'Jó',floor:.5,buildingFloors:3});await advanceEditor(t,5);submitEditor(t);await settle();
 let completed=storedOnboarding(t);assert.equal(completed.phase,'awaiting-auth');assert.equal(completed.completedData.isAttic,null,'Untouched unknown attic is still unknown in the final creation payload');const receipt=completed.creationRequestId;
 await t.click({action:'onboarding-edit'});await editorAction(t,'editor-step-button-3');const checkbox=t.document.getElementById('f-isAttic');
 changeChoice(t,checkbox,true);assert.equal(storedOnboarding(t).data.isAttic,true);changeChoice(t,checkbox,false);assert.equal(storedOnboarding(t).data.isAttic,false,'An explicit uncheck records a known non-attic property');
 await advanceEditor(t,5);submitEditor(t);await settle();completed=storedOnboarding(t);assert.equal(completed.completedData.isAttic,false);assert.equal(completed.creationRequestId,receipt);
});

test('a legacy energy certificate can be cleared directly while its slider remains unspecified',async()=>{
 const raw=configuredCriteriaRaw('property');Object.assign(raw.properties.find(item=>item.id==='own-p1'),{energyRating:'AA',energyRatingScheme:''});
 const t=await setup({initialRaw:raw});t.ui.openEditor('property','own-p1');await advanceEditor(t,4);
 const input=t.document.getElementById('f-energyRating'),scheme=t.document.getElementById('f-energyRatingScheme'),slider=t.document.getElementById('f-energyRating-slider'),legacy=t.document.getElementById('energyRating-legacy');
 assert.equal(input.value,'AA');assert.equal(slider.value,'0');assert.equal(scheme.value,'');assert.equal(legacy.hidden,false);
 await editorAction(t,'f-energyRating-clear-legacy');assert.equal(input.value,'');assert.equal(scheme.value,'');assert.equal(slider.value,'0');assert.equal(slider.getAttribute('aria-valuetext'),'Nem adom meg');assert.equal(legacy.hidden,true);assert.equal(t.document.activeElement,slider);
 await advanceEditor(t,5);submitEditor(t);await settle();const saved=t.model.getState().properties.find(item=>item.id==='own-p1');assert.equal(saved.energyRating,'');assert.equal(saved.energyRatingScheme,'');
});

function feedbackPublicProperty(key){return {kind:'property',sourceKey:key,title:'Nyilvános otthon',ownerFirstName:'Réka',ownerAccountType:'private',listing:{title:'Nyilvános otthon',city:'Debrecen',type:'Lakás',price:90,area:65,rooms:2.5,description:'Világos nyilvános otthon.'},prefill:{locations:[getLocation('city:Debrecen')],type:'Lakás',price:90,area:65,rooms:2.5}};}
test('public listing navigation defers pending feedback without blocking CTAs and preserves an in-flight answer acknowledgement',async()=>{
 const key=publicSourceKey('property','f'),detail=feedbackPublicProperty(key);
 for(const action of ['cta','login']){
  const prompt={id:'public-feedback-'+action,propertyId:'p1',title:'Segíts Rékának egy visszajelzéssel',options:feedbackHelpers.FEEDBACK_OPTIONS};
  const t=await setup({hosted:true,authenticated:true,hash:'#discover',fetchPublicListing:async()=>detail,apiOverrides:{pendingFeedback:async()=>({feedbackPrompt:prompt})}});
  assert.equal(t.ui.getFeedbackPrompt()?.id,prompt.id);assert.ok(t.document.getElementById('feedback-prompt-title'));
  t.ctx.location.hash='#listing/property/'+key;await t.ui.render();await settle();assert.equal(t.ui.getFeedbackPrompt(),null);assert.equal(t.document.getElementById('feedback-prompt-title'),null);assert.match(t.document.getElementById('app').innerHTML,/Nyilvános otthon/);
  if(action==='cta'){await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:key});assert.equal(t.ctx.location.hash,'#onboarding');assert.ok(t.document.getElementById('entity-form'));}
  else{await t.click({action:'auth-mode',mode:'login'});assert.equal(t.ctx.location.hash,'#login');assert.ok(t.document.getElementById('hosted-auth-form'));}
  await settle();assert.equal(t.document.getElementById('feedback-prompt-title'),null,'Deferred feedback must never cover a public page or an unrelated form');
  t.ctx.location.hash='#discover';await t.ui.render();await settle();assert.equal(t.ui.getFeedbackPrompt()?.id,prompt.id);assert.ok(t.document.getElementById('feedback-prompt-title'),'Returning to the workspace restores its still-pending feedback');
 }
 let pending={id:'public-feedback-flight',propertyId:'p1',title:'Segíts Rékának egy visszajelzéssel',options:feedbackHelpers.FEEDBACK_OPTIONS},resolveAnswer,writes=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',fetchPublicListing:async()=>detail,apiOverrides:{pendingFeedback:async()=>({feedbackPrompt:pending}),answerFeedback:async()=>{writes++;await new Promise(resolve=>{resolveAnswer=resolve;});pending=null;return {accepted:true};}}});
 const answering=t.click({action:'feedback-answer',reason:'layout'});await settle();assert.equal(writes,1);assert.equal(typeof resolveAnswer,'function');
 t.ctx.location.hash='#listing/property/'+key;await t.ui.render();await settle();assert.equal(t.ui.getFeedbackPrompt(),null);await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:key});const form=t.document.getElementById('entity-form');assert.ok(form);const description=t.document.getElementById('f-description');description.value='A közben megnyitott űrlap maradjon meg.';formInputEvent(t,description,'input');
 resolveAnswer();await answering;await settle();assert.equal(writes,1);assert.equal(t.document.getElementById('entity-form'),form,'An accepted answer cannot overwrite the unrelated public onboarding form');assert.equal(description.value,'A közben megnyitott űrlap maradjon meg.');assert.equal(t.document.getElementById('feedback-prompt-title'),null);
 t.ctx.location.hash='#discover';await t.ui.render();await settle();assert.equal(t.ui.getFeedbackPrompt(),null);assert.equal(t.document.getElementById('feedback-prompt-title'),null,'The acknowledged deferred invitation must not reopen');
});

test('a full public listing CTA uses fresh detail parameters before an older teaser cached under the same source',async()=>{
 const key=publicSourceKey('property','b'),landing=landingFixture();landing.properties[0]={...landing.properties[0],sourceKey:key,price:60,area:50,rooms:2,prefill:{locations:[getLocation('district:Budapest:13')],type:'Lakás',price:60,area:50,rooms:2,heatingType:'Gázkazán / cirkó'}};
 const detail={...feedbackPublicProperty(key),prefill:{locations:[getLocation('city:Debrecen')],type:'Lakás',price:110,area:88,rooms:3.5,heatingType:'Hőszivattyú',energyRating:'B',energyRatingScheme:'2023'}};
 const t=await setup({hosted:true,hash:'#landing',fetchLanding:async()=>landing,fetchPublicListing:async()=>detail});assert.match(t.document.getElementById('app').innerHTML,/Napfényes erkélyes otthon/);
 t.ctx.location.hash='#listing/property/'+key;await t.ui.render();await beginNewListingDraft(t,{action:'onboarding-start',kind:'search',source:key});const draft=storedOnboarding(t);
 assert.equal(draft.kind,'search');assert.equal(Number(draft.data.maxPrice),125,'Fresh110M detail seeds125M after the10% cushion and5M rounding');assert.equal(Number(draft.data.minArea),75);assert.equal(Number(draft.data.minRooms),3);assert.deepEqual([...draft.data.locationIds],['city:Debrecen']);assert.deepEqual([...draft.data.heatingTypes],['Hőszivattyú']);assert.equal(draft.data.minEnergyRating,'B');assert.deepEqual(draft.origin,onboardingHelpers.originFromListing('property',key));
});


test('address privacy shows the house-number choice only while its street is visible and preserves its saved intent',async()=>{
 const t=await setup({initialRaw:configuredCriteriaRaw('property')});t.ui.openEditor('property','own-p1');
 const street=t.document.getElementById('f-hideStreet'),number=t.document.getElementById('f-hideHouseNumber'),choice=t.document.getElementById('house-number-visibility');
 assert.equal(street.checked,true);assert.equal(number.checked,true);assert.equal(choice.hidden,true);
 changeChoice(t,street,false);assert.equal(choice.hidden,false);assert.equal(number.checked,true,'Revealing the street does not expose its house number');assert.equal(number.disabled,false);
 changeChoice(t,number,false);assert.equal(number.checked,false);assert.equal(street.checked,false);assert.equal(choice.hidden,false);
 changeChoice(t,street,true);assert.equal(number.checked,true);assert.equal(choice.hidden,true);
 changeChoice(t,street,false);assert.equal(number.checked,true);assert.equal(choice.hidden,false);
 changeChoice(t,number,false);await advanceEditor(t,5);submitEditor(t);await settle();
 const saved=t.model.getState().properties.find(row=>row.id==='own-p1');assert.equal(saved.hideStreet,false);assert.equal(saved.hideHouseNumber,false);
});

test('building diagrams fill only the selected property floor or all floors through the selected building height',async()=>{
 const raw=configuredCriteriaRaw('property');Object.assign(raw.properties.find(item=>item.id==='own-p1'),{floor:0,buildingFloors:3});const t=await setup({initialRaw:raw});t.ui.openEditor('property','own-p1');await advanceEditor(t,3);
 const buttons=name=>t.document.getElementById('entity-form').querySelectorAll('button').filter(button=>button.dataset.buildingNumber===name),select=(name,value)=>{const row=buttons(name).find(button=>button.dataset.buildingNumberValue===String(value));assert.ok(row);assert.equal(row.classList.contains('building-floor-row'),true);row.handlers.click({target:row,currentTarget:row,preventDefault(){}});return row;};
 assert.match(t.document.html,/class="building-stack"/);assert.match(t.document.html,/building-selector-height/);assert.doesNotMatch(t.document.html,/>11\. emelet</);
 const floor=select('floor',4);assert.equal(floor.getAttribute('aria-pressed'),'true');assert.equal(buttons('floor').filter(button=>button.dataset.filled==='true').length,1);
 const total=select('buildingFloors',5);for(const row of buttons('buildingFloors'))assert.equal(row.dataset.filled,String(row.dataset.buildingNumberValue!=='other'&&Number(row.dataset.buildingNumberValue)<=5));
 select('buildingFloors',5);assert.equal(total.getAttribute('aria-pressed'),'false');assert.equal(buttons('buildingFloors').filter(button=>button.dataset.filled==='true').length,0);assert.equal(t.document.getElementById('f-buildingFloors').value,'');
 select('buildingFloors','other');assert.equal(buttons('buildingFloors').every(button=>button.dataset.filled==='true'),true);assert.equal(t.document.getElementById('buildingFloors-other-field').hidden,false);assert.equal(t.document.activeElement.id,'f-buildingFloorsOther');
 const exact=t.document.getElementById('f-buildingFloorsOther');exact.value='14';formInputEvent(t,exact,'input');assert.equal(t.document.getElementById('f-buildingFloors').value,'14');
 select('floor',4);assert.equal(t.document.getElementById('f-floor').value,'');select('floor','other');assert.equal(t.document.getElementById('floor-other-field').hidden,false);assert.equal(t.document.getElementById('f-floorOther').disabled,false);
});

test('search budget hiding is opt-in and its displayed amount becomes required only while enabled',async()=>{
 const raw=configuredCriteriaRaw('search');Object.assign(raw.searches.find(row=>row.id==='own-s1'),{maxPrice:80,publicMaxPrice:null});
 const t=await setup({initialRaw:raw});t.ui.openEditor('search','own-s1');await advanceEditor(t,2);
 const actual=t.document.getElementById('f-maxPrice'),publicLimit=t.document.getElementById('f-publicMaxPrice'),hide=t.document.getElementById('f-hideMaxPrice'),shown=t.document.getElementById('public-max-price-field'),lock=t.document.getElementById('maxPrice-lock');
 assert.equal(hide.checked,false);assert.equal(shown.hidden,true);assert.equal(publicLimit.disabled,true);assert.equal(publicLimit.required,false);assert.equal(lock.hidden,true);
 assert.equal(publicLimit.getAttribute('aria-describedby'),null);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Ezt csak te és a párosító algoritmus látja|Ezt az összeget látják az eladók|Publikus maximum ár/);assert.match(t.document.getElementById('app').innerHTML,/Megjelenített maximum <span class="budget-label-tail">\(millió Ft\)/);
 actual.value='85';formInputEvent(t,actual,'input');assert.equal(publicLimit.value,'','Changing the real maximum never invents a displayed budget');
 changeChoice(t,hide,true);assert.equal(shown.hidden,false);assert.equal(publicLimit.disabled,false);assert.equal(publicLimit.required,true);assert.equal(lock.hidden,false);assert.equal(publicLimit.value,'','Enabling hiding still requires an explicitly entered displayed maximum');
 publicLimit.value='';formInputEvent(t,publicLimit,'input');await editorAction(t,'editor-next');assert.equal(editorStep(t),2);assert.equal(t.document.activeElement,publicLimit,'Hiding the actual cap requires a displayed maximum');
 publicLimit.value='85';formInputEvent(t,publicLimit,'input');actual.value='90';formInputEvent(t,actual,'change');assert.equal(publicLimit.value,'85','Even a displayed limit equal to the old real maximum is never resynchronized');
 publicLimit.value='70';formInputEvent(t,publicLimit,'input');actual.value='80';formInputEvent(t,actual,'input');assert.equal(publicLimit.value,'70','A customized advertised limit must survive true-budget edits');
 publicLimit.value='81';formInputEvent(t,publicLimit,'input');await editorAction(t,'editor-next');assert.equal(editorStep(t),2);assert.match(publicLimit.validationMessage,/nem lehet magasabb/);assert.equal(t.document.activeElement,publicLimit);
 publicLimit.value='70';formInputEvent(t,publicLimit,'input');const title=t.document.getElementById('f-title');title.value='';formInputEvent(t,title,'input');await advanceEditor(t,5);assert.doesNotMatch(title.value,/80/);assert.match(title.value,/70/);submitEditor(t);await settle();
 let saved=t.model.getState().searches.find(row=>row.id==='own-s1');assert.equal(saved.maxPrice,80);assert.equal(saved.publicMaxPrice,70);
 t.ui.openEditor('search','own-s1');assert.equal(t.document.getElementById('f-hideMaxPrice').checked,true);assert.equal(t.document.getElementById('f-maxPrice').value,'80');assert.equal(t.document.getElementById('f-publicMaxPrice').value,'70');
 changeChoice(t,t.document.getElementById('f-hideMaxPrice'),false);assert.equal(t.document.getElementById('public-max-price-field').hidden,true);assert.equal(t.document.getElementById('maxPrice-lock').hidden,true);assert.equal(t.document.getElementById('f-publicMaxPrice').required,false);assert.equal(t.document.getElementById('f-publicMaxPrice').disabled,true);
 await advanceEditor(t,5);submitEditor(t);await settle();saved=t.model.getState().searches.find(row=>row.id==='own-s1');assert.equal(saved.maxPrice,80);assert.equal(saved.publicMaxPrice,null,'Turning hiding off clears the separate public cap on save');
});

test('displayed-budget explanation preserves the open search and its manually entered values',async()=>{
 const raw=configuredCriteriaRaw('search');Object.assign(raw.searches.find(row=>row.id==='own-s1'),{maxPrice:80,publicMaxPrice:70});
 const t=await setup({initialRaw:raw});t.ui.openEditor('search','own-s1');await advanceEditor(t,2);
 const info=t.document.getElementById('public-max-price-info'),help=t.document.getElementById('public-budget-help');
 info.dispatchEvent({type:'click',target:info,preventDefault(){}});
 assert.equal(info.getAttribute('aria-expanded'),'true');assert.equal(help.getAttribute('open'),'');
 assert.match(t.document.getElementById('app').innerHTML,/Mire jó a megjelenített maximum ár\?/);assert.match(t.document.getElementById('app').innerHTML,/a valódi maximumot csak te láthatod/);assert.match(t.document.getElementById('app').innerHTML,/Így meg tudod őrizni az alkupozíciódat/);
 t.document.getElementById('public-budget-help-understood').dispatchEvent({type:'click'});
 assert.equal(info.getAttribute('aria-expanded'),'false');assert.equal(help.getAttribute('open'),null);assert.equal(t.document.activeElement,info);
 assert.equal(editorStep(t),2);assert.equal(t.document.getElementById('f-maxPrice').value,'80');assert.equal(t.document.getElementById('f-publicMaxPrice').value,'70');
});

test('guest budget hiding and displayed maximum survive autosave without disclosing the true amount in an automatic title',async()=>{
 const data={type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80,minArea:40,minRooms:null,maxRooms:null},draft=onboardingHelpers.createDraft('search',data,{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:true,completedSteps:[0,1]}}),storage={[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)};
 let t=await setup({hosted:true,hash:'#onboarding',regionStorage:storage});await advanceEditor(t,2);const publicLimit=t.document.getElementById('f-publicMaxPrice');assert.equal(t.document.getElementById('f-hideMaxPrice').checked,false);assert.equal(publicLimit.disabled,true);
 changeChoice(t,t.document.getElementById('f-hideMaxPrice'),true);publicLimit.value='70';formInputEvent(t,publicLimit,'input');assert.equal(storedOnboarding(t).data.hideMaxPrice,true);assert.equal(storedOnboarding(t).data.publicMaxPrice,'70');assert.equal(Number(storedOnboarding(t).data.maxPrice),80);
 t=await setup({hosted:true,hash:'#onboarding',regionStorage:t.regionStorage});assert.equal(t.document.getElementById('f-hideMaxPrice').checked,true);assert.equal(t.document.getElementById('f-publicMaxPrice').value,'70');assert.equal(t.document.getElementById('f-maxPrice').value,'80');await advanceEditor(t,5);assert.match(t.document.getElementById('f-title').value,/70/);assert.doesNotMatch(t.document.getElementById('f-title').value,/80/);submitEditor(t);await settle();assert.equal(t.ctx.location.hash,'#register');assert.equal(Number(storedOnboarding(t).data.publicMaxPrice),70);assert.equal(Number(storedOnboarding(t).data.maxPrice),80);
});

test('previously automatic search names follow a new displayed budget while truly custom titles remain unchanged',async()=>{
 for(const custom of [false,true]){
  const raw=configuredCriteriaRaw('search'),item=raw.searches.find(row=>row.id==='own-s1');Object.assign(item,{maxPrice:80,publicMaxPrice:null,minArea:40,minRooms:2});item.locations=item.locationIds.map(getLocation);item.title=custom?'Saját különleges elképzelésem':onboardingHelpers.suggestEntityTitle('search',item);
  const t=await setup({initialRaw:raw});t.ui.openEditor('search','own-s1');changeChoice(t,t.document.getElementById('f-hideMaxPrice'),true);const publicLimit=t.document.getElementById('f-publicMaxPrice');publicLimit.value='70';formInputEvent(t,publicLimit,'input');
  assert.equal(t.document.getElementById('f-title').value,custom?item.title:onboardingHelpers.suggestEntityTitle('search',{...item,publicMaxPrice:70}));
 }
});


async function choosePublicLocation(t,id){
 const input=t.document.getElementById('landing-location-input');input.value=getLocation(id).label;input.handlers.input();t.runTimers();await settle();
 const list=t.document.getElementById('landing-location-options');assert.match(list.innerHTML,new RegExp(id.replaceAll('.','\\.')));
 const target={dataset:{locationId:id},closest:()=>target};list.handlers.click({target});await settle();
}

test('landing loads no map until its map button opens the dedicated public search page',async()=>{
 const t=await setup({hosted:true,hash:'#landing',mockMaps:true,captureTimers:true});await settle();
 assert.equal(t.document.getElementById('landing-location-map'),null);assert.equal(t.maps.length,0,'The landing must not instantiate the map renderer');
 const button=t.document.getElementById('landing-open-map');assert.ok(button);assert.equal(button.dataset.action,'landing-map');assert.match(t.document.getElementById('app').innerHTML,/Térkép/);
 await choosePublicLocation(t,'city:Debrecen');await t.click({action:'landing-map'});await settle();
 assert.equal(t.ctx.location.hash,'#map-search');assert.ok(t.document.getElementById('map-search-page'));assert.ok(t.document.getElementById('map-search-back'));
 const map=activeMap(t,'landing-location-map');assert.deepEqual(map.ids,['city:Debrecen']);
 assert.equal(t.document.getElementById('landing-region'),null,'The map page contains the location search rather than the ordinary landing teasers');
 const venkert=debrecenQuarter('Vénkert');assert.equal(map.select(venkert.id),true);assert.deepEqual(map.ids,[venkert.id]);
 const input=t.document.getElementById('landing-location-input');input.value='megőrzött részleges keresés';input.handlers.input();
 await t.click({action:'landing'});await settle();assert.equal(map.disposed,true);assert.equal(t.document.getElementById('landing-location-map'),null);
 assert.equal(t.document.getElementById('landing-location-input').value,'megőrzött részleges keresés');assert.match(t.document.getElementById('landing-location-chips').innerHTML,/Vénkert/);
 assert.equal(map.select('city:Szeged'),false,'Callbacks from a removed map cannot mutate the text-only landing');
 await t.click({action:'landing-map'});await settle();const nextMap=activeMap(t,'landing-location-map');assert.notEqual(nextMap,map);assert.deepEqual(nextMap.ids,[venkert.id]);
 const form=t.document.getElementById('landing-search-form');form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(storedOnboarding(t),null,'Unselected typed text must be resolved or cleared before handoff');assert.match(t.document.getElementById('landing-location-error').textContent,/javasolt helyszínek/);
 const query=t.document.getElementById('landing-location-input');query.value='';query.handlers.input();form.handlers.submit({preventDefault(){},currentTarget:form});await settle();
 assert.deepEqual(storedOnboarding(t).data.locationIds,[venkert.id]);assert.equal(editorStep(t),1,'Map Search has already completed the location topic');assert.equal(nextMap.disposed,true);
 await t.click({action:'landing'});await settle();assert.equal(t.document.getElementById('landing-location-input').value,'');assert.equal(t.document.getElementById('landing-location-chips').innerHTML,'');assert.equal(t.document.getElementById('landing-location-map'),null);
});

test('direct map entry requires a selected canonical place and cleans its renderer before authentication',async()=>{
 const t=await setup({hosted:true,hash:'#map-search',mockMaps:true});await settle();
 assert.ok(t.document.getElementById('map-search-page'));const map=activeMap(t,'landing-location-map'),form=t.document.getElementById('landing-search-form');
 form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(t.ctx.location.hash,'#map-search');assert.equal(storedOnboarding(t),null);assert.match(t.document.getElementById('landing-location-error').textContent,/helyszín/iu);
 await t.click({action:'auth-mode',mode:'register'});await settle();assert.equal(map.disposed,true);assert.ok(t.document.getElementById('hosted-auth-form'));
 assert.equal(map.select('city:Debrecen'),false);assert.equal(storedOnboarding(t),null,'An old map cannot silently create a draft after leaving');
});

test('required registration phone explains its privacy while login remains independent of phone',async()=>{
 const t=await setup({hosted:true});await t.click({action:'auth-mode',mode:'register'});
 const phone=t.document.getElementById('f-phone');assert.ok(phone);assert.equal(phone.type,'tel');assert.equal(phone.required,true);assert.equal(phone.getAttribute('aria-describedby'),'f-phone-privacy');assert.equal(phone.getAttribute('placeholder'),'pl. +36 30 123 4567');
 assert.equal(t.document.getElementById('f-email').getAttribute('placeholder'),'pl. pelda@example.com');
 const firstName=t.document.getElementById('f-name'),lastName=t.document.getElementById('f-lastName');
 assert.equal(firstName.name,'firstName');assert.equal(firstName.required,true);assert.equal(lastName.name,'lastName');assert.equal(lastName.required,false);
 const helper=t.document.getElementById('f-phone-privacy');assert.ok(helper);const html=t.document.getElementById('app').innerHTML,fragment=html.slice(html.indexOf('id="f-phone-privacy"'),html.indexOf('id="f-phone-privacy"')+1000);
 assert.match(fragment,/<svg\b/);assert.match(fragment,/<span class="sr-only">Rejtve marad<\/span>/);
 for(const id of ['f-phone','f-email','f-lastName']){
  assert.equal(t.document.getElementById(id).getAttribute('aria-describedby'),id+'-privacy');assert.ok(t.document.getElementById(id+'-privacy'));
  const start=html.indexOf('id="'+id+'-privacy"'),end=html.indexOf('</small>',start),hint=html.slice(start,end);
  assert.match(hint,/<svg\b/);assert.match(hint,/<span class="sr-only">Rejtve marad<\/span>/,'Only the lock is visible; the explanatory field hint remains available to screen readers');
 }
 assert.match(html,/<div class="form-row registration-name-row">[\s\S]*?name="lastName"[\s\S]*?name="firstName"/,'Family and given names share a row in Hungarian name order');
 const notice=html.indexOf('class="registration-privacy-notice"'),roles=html.indexOf('id="f-accountType"');assert.ok(notice>0&&notice<roles);
 assert.match(html,/Elérhetőségeid rejtve maradnak\. Te döntöd el, hogy kivel akarod felvenni a kapcsolatot\. Adataidat sem ingatlanirodának, sem egyéb harmadik félnek nem adjuk ki\./);
 assert.match(html,/<div class="phone-label-row"><label\b[^>]*for="f-phone"[^>]*>[\s\S]*?<\/label><small id="f-phone-privacy" class="phone-privacy-help phone-privacy-inline">[\s\S]*?<\/small><\/div><input id="f-phone"/,'Registration places the description beside the phone label, above its input');
 assert.match(html,/<\/form><p class="auth-required-legend"><span class="required-marker" aria-hidden="true">\*<\/span>: kötelezően kitöltendő mező<\/p><\/main>/,'The required-field explanation belongs at the bottom of registration');
 const password=t.document.getElementById('f-password');assert.equal(password.getAttribute('minlength'),'6');assert.equal(password.getAttribute('placeholder'),'Legalább 6 karakter');password.value='Teszt';assert.equal(password.checkValidity(),false);password.value='Teszt6';formInputEvent(t,password,'input');assert.equal(password.checkValidity(),true);
 assert.doesNotMatch(html,/Tedd közzé, mit kínálsz vagy keresel\./,'Registration omits the redundant marketing introduction');
 await submitHostedAuth(t,{...hostedCredentials,firstName:'Anna',lastName:'Új Teszt',phone:'   '});await settle();assert.equal(t.connected.length,0);assert.ok(t.document.getElementById('hosted-auth-form'));assert.match(t.document.getElementById('auth-error').textContent,/telefonszám/iu);
 await t.click({action:'auth-mode',mode:'login'});assert.equal(t.document.getElementById('f-phone'),null);assert.equal(t.document.getElementById('f-password').getAttribute('minlength'),'6');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/auth-required-legend/);await submitHostedAuth(t,hostedCredentials);await settle();assert.equal(t.connected.length,1);assert.ok(t.document.getElementById('candidate'));
});

test('search onboarding registration describes matching homes rather than only saving the profile',async()=>{
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{type:'Lakás',locationIds:['city:Debrecen'],maxPrice:80,minArea:40}));
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}});
 const html=t.document.getElementById('app').innerHTML;
 assert.match(html,/A regisztráció vagy bejelentkezés után mutatjuk a keresésednek megfelelő ingatlanokat/);
 assert.doesNotMatch(html,/A regisztráció vagy bejelentkezés után elmentjük a keresésedet/);
});

test('seller onboarding registration promises relevant buyers rather than only saving the advertisement',async()=>{
 const draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',{title:'Debreceni lakás',type:'Lakás',locationId:'city:Debrecen',price:80,area:40}));
 const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}});
 const html=t.document.getElementById('app').innerHTML;
 assert.match(html,/A regisztráció vagy bejelentkezés után mutatjuk, kik keresnek olyan ingatlant, mint a tiéd\./);
 assert.doesNotMatch(html,/A regisztráció vagy bejelentkezés után elmentjük a hirdetésedet\./);
});

test('discovery contact buttons use a contact icon and preserve ordinary mutual-match and price semantics',async()=>{
 const t=await setup();let html=t.document.getElementById('app').innerHTML;
 const positive=()=>t.document.getElementById('app').innerHTML.match(/<button\b[^>]*data-action="like"[^>]*>([\s\S]*?)<\/button>/)?.[1]||'';
 assert.match(html,/decision-caption-text">Elfogadom, vegyük fel<br>\s*a kapcsolatot!/);assertDockCost(html,0);assert.match(positive(),/data-icon="contact"/);assert.doesNotMatch(positive(),/data-icon="heart"/);
 t.ui.openDetails();await settle();const buyerPage=t.document.getElementById('app').innerHTML,buyerDetails=buyerPage.match(/<button\b[^>]*data-action="public-listing-decision"[^>]*data-liked="true"[^>]*>([\s\S]*?)<\/button>/)?.[1]||'';assert.match(buyerPage,/decision-caption-text">Elfogadom, vegyük fel<br>\s*a kapcsolatot!/);assertDockCost(buyerPage,0);assert.match(buyerDetails,/data-icon="contact"/);assert.match(buyerDetails,/data-part="phone"/);assert.match(buyerDetails,/data-part="message"/);assert.doesNotMatch(buyerPage,/Tetszik az ingatlan/);await t.click({action:'public-listing-back'});await settle();
 await t.click({action:'like'});assert.match(t.document.getElementById('modal-root').innerHTML,/Kölcsönös az érdeklődés/);assert.equal(t.model.getState().credits,24);
 await t.click({action:'close'});await t.click({action:'activate-one',kind:'property',id:'own-p1'});html=t.document.getElementById('app').innerHTML;assertDockCost(html,2);assert.match(positive(),/data-icon="contact"/);
 t.ui.openDetails();await settle();assertDockCost(t.document.getElementById('app').innerHTML,2);await t.click({action:'public-listing-back'});await settle();
 const before=t.model.getState();await t.click({action:'like'});assert.equal(t.model.getState().credits,before.credits-2);assert.equal(t.model.getState().ledger.filter(row=>row.type==='seller_like').length,1);
});

test('a late landing refresh cannot replace or recreate an open public map and its query',async()=>{
 let resolveRefresh,requests=0;const waiting=new Promise(resolve=>{resolveRefresh=resolve;});
 const t=await setup({hosted:true,hash:'#landing',mockMaps:true,fetchLanding:()=>++requests===1?landingFixture():waiting});
 const refreshing=t.click({action:'landing-retry'});await settle();await t.click({action:'landing-map'});await settle();
 const map=activeMap(t,'landing-location-map'),input=t.document.getElementById('landing-location-input');input.value='folyamatban lévő helyszín';input.handlers.input();assert.equal(map.select('city:Debrecen'),true);input.value='még szerkesztett szöveg';input.handlers.input();
 resolveRefresh(landingFixture('HU321'));await refreshing;await settle();
 assert.equal(t.ctx.location.hash,'#map-search');assert.ok(t.document.getElementById('map-search-page'));assert.equal(activeMap(t,'landing-location-map'),map);assert.equal(map.disposed,false);
 assert.equal(t.document.getElementById('landing-location-input'),input);assert.equal(input.value,'még szerkesztett szöveg');assert.deepEqual(map.ids,['city:Debrecen']);
});


test('campaign pages start the correct anonymous wizard and preserve the campaign query',async()=>{
 for(const [audience,pathname,kind] of [['seller','/eladoknak/','property'],['buyer','/otthonkeresoknek/','search']]){
  const t=await setup({hosted:true,pathname,search:'?utm_source=google&utm_campaign='+audience});
  const html=t.document.getElementById('app').innerHTML;
  assert.match(html,new RegExp('class="campaign-page campaign-'+audience+'"'));
  assert.ok(html.includes(campaignHelpers.campaignMetadata(audience).title.split(' | ')[0])||html.includes('id="campaign-title"'));
  assert.match(html,new RegExp('href="/#onboarding\\?kind='+kind+'" data-action="onboarding-start" data-kind="'+kind+'"'));
  assert.equal(t.document.getElementById('hosted-auth-form'),null);
  await t.click({action:'onboarding-start',kind});
  assert.ok(t.document.getElementById('onboarding-page'));assert.equal(t.ctx.location.hash,'#onboarding');assert.equal(t.ctx.location.pathname,'/');
  assert.equal(t.ctx.location.search,'?utm_source=google&utm_campaign='+audience);
  const label=t.document.getElementById('app').innerHTML;assert.match(label,new RegExp(kind==='property'?'Milyen ingatlanod van':'Milyen otthonra vágysz'));
  const draft=storedOnboarding(t);if(kind==='property')assert.equal(draft.kind,'property');
 }
});

test('buyer campaign location search validates canonical choices and starts the second wizard step',async()=>{
 const t=await setup({hosted:true,pathname:'/otthonkeresoknek/',search:'?utm_source=google&utm_campaign=buyer',mockMaps:true,captureTimers:true});
 const form=t.document.getElementById('landing-search-form'),input=t.document.getElementById('landing-location-input');
 assert.ok(form);assert.ok(t.document.getElementById('landing-open-map'));assert.equal(t.maps.length,0);assert.equal(t.landingCalls.length,0);
 form.handlers.submit({preventDefault(){},currentTarget:form});await settle();
 assert.equal(storedOnboarding(t),null);assert.match(t.document.getElementById('landing-location-error').textContent,/helyszín/iu);
 await choosePublicLocation(t,'city:Debrecen');await choosePublicLocation(t,'city:Szeged');
 input.value='kiválasztatlan helyszín';input.handlers.input();form.handlers.submit({preventDefault(){},currentTarget:form});await settle();
 assert.equal(storedOnboarding(t),null);assert.match(t.document.getElementById('landing-location-error').textContent,/javasolt helyszínek/);
 input.value='';input.handlers.input();form.handlers.submit({preventDefault(){},currentTarget:form});await settle();
 assert.deepEqual(storedOnboarding(t).data.locationIds,['city:Debrecen','city:Szeged']);assert.equal(editorStep(t),1);
 assert.equal(t.ctx.location.pathname,'/');assert.equal(t.ctx.location.search,'?utm_source=google&utm_campaign=buyer');
 await t.ctx.history.back();await settle();
 assert.equal(t.ctx.location.pathname,'/otthonkeresoknek/');assert.equal(t.document.getElementById('landing-location-input').value,'');
 assert.equal(t.document.getElementById('landing-location-chips').innerHTML,'');
});

test('buyer campaign map preserves its places and unfinished query on browser Back and cleans stale callbacks',async()=>{
 const t=await setup({hosted:true,pathname:'/otthonkeresoknek/',search:'?utm_campaign=buyer-map',mockMaps:true,captureTimers:true});
 await choosePublicLocation(t,'city:Debrecen');await t.click({action:'landing-map'});await settle();
 assert.equal(t.ctx.location.hash,'#map-search');assert.equal(t.ctx.location.search,'?utm_campaign=buyer-map');
 const map=activeMap(t,'landing-location-map'),venkert=debrecenQuarter('Vénkert');assert.deepEqual(map.ids,['city:Debrecen']);
 assert.equal(map.select(venkert.id),true);const input=t.document.getElementById('landing-location-input');input.value='még szerkesztett keresés';input.handlers.input();
 await t.ctx.history.back();await settle();
 assert.equal(t.ctx.location.pathname,'/otthonkeresoknek/');assert.equal(t.ctx.location.hash,'');assert.equal(t.ctx.location.search,'?utm_campaign=buyer-map');
 assert.equal(t.document.getElementById('landing-location-input').value,'még szerkesztett keresés');assert.match(t.document.getElementById('landing-location-chips').innerHTML,/Vénkert/);
 assert.equal(map.disposed,true);assert.equal(map.select('city:Szeged'),false);assert.equal(t.document.getElementById('landing-location-map'),null);
 assert.equal(t.landingCalls.length,0,'The buyer search does not need the public teaser or coarse-region request');
});

test('seller campaign shares coarse county detection, saved selection and public search cards with the landing',async()=>{
 const fetchDemand=({region}={})=>{const data=landingFixture(region);return {...data,regions:data.regions.map(row=>({...row,label:row.label+(row.id==='HU110'?'':' vármegye')})),searches:data.searches.length?Array.from({length:12},(_,i)=>({...data.searches[0],title:'Kertes otthont keresünk '+i})):[]};};
 const t=await setup({hosted:true,pathname:'/eladoknak/',detectLandingRegion:async()=> 'HU321',fetchLanding:fetchDemand});await settle();
 const select=t.document.getElementById('seller-campaign-region');assert.ok(select);assert.equal(select.value,'HU321');
 assert.deepEqual(JSON.parse(JSON.stringify(t.landingCalls)),[{},{region:'HU321'}]);
 assert.match(t.document.getElementById('seller-campaign-results').innerHTML,/Debrecen|Kertes otthont keresünk/);
 assert.equal((t.document.getElementById('seller-campaign-results').innerHTML.match(/class="landing-search-card compact-listing-card"/g)||[]).length,8);
 assert.doesNotMatch(select.innerHTML,/vármegye/iu,'The county field label already supplies the suffix');
 assert.doesNotMatch(t.document.getElementById('seller-campaign-results').innerHTML,/landing-property-card/);
 select.value='HU232';await select.handlers.change({currentTarget:select});await settle();
 assert.equal(t.document.getElementById('seller-campaign-region'),select,'Refreshing demand keeps the county picker node');
 assert.equal(t.regionStorage.get('otthonra.landing.region'),'HU232');
 assert.match(t.document.getElementById('seller-campaign-results').innerHTML,/Ebben a vármegyében még nincs keresés/);
 await t.click({action:'landing-national'});assert.equal(select.value,'');assert.match(t.document.getElementById('seller-campaign-results').innerHTML,/landing-search-card/);
 const saved=await setup({hosted:true,pathname:'/eladoknak/',regionStorage:{'otthonra.landing.region':'HU321'},detectLandingRegion:async()=>{throw new Error('An explicit county must not need geolocation');}});await settle();
 assert.equal(saved.document.getElementById('seller-campaign-region').value,'HU321');
 const buyer=await setup({hosted:true,pathname:'/otthonkeresoknek/'});await settle();assert.equal(buyer.landingCalls.length,0,'The buyer campaign keeps its existing static content');
});

test('buyer campaign keeps every selected place directly removable inside its query field',async()=>{
 const t=await setup({hosted:true,pathname:'/otthonkeresoknek/',mobile:true,captureTimers:true});
 const chips=t.document.getElementById('landing-location-chips'),input=t.document.getElementById('landing-location-input');assertInlinePlaceField(t,chips,input);assert.equal(chips.innerHTML,'');
 assert.doesNotMatch(t.document.getElementById('buyer-campaign-search').innerHTML,/landing-location-source/);
 await choosePublicLocation(t,'city:Debrecen');removeSelectedPlace(chips,'city:Debrecen');assert.equal(chips.innerHTML,'');assert.equal(t.document.activeElement,input);
 for(const id of ['city:Debrecen','city:Szeged','city:Solymár','city:Pilisvörösvár'])await choosePublicLocation(t,id);
 assertInlinePlaceField(t,chips,input);assert.equal((chips.innerHTML.match(/data-remove-location=/g)||[]).length,4);
 input.value='további hely';removeSelectedPlace(chips,'city:Szeged');assert.equal(input.value,'további hely');assert.equal(t.document.activeElement,input);
 for(const id of ['city:Debrecen','city:Solymár','city:Pilisvörösvár'])removeSelectedPlace(chips,id);assert.equal(chips.innerHTML,'');
 await t.click({action:'onboarding-start',kind:'search'});assert.ok(t.document.getElementById('entity-form'));
});

test('returning to the location topic preserves wrapped selections and their removal controls',async()=>{
 const t=await setup({mockMaps:true});t.ui.openEditor('search','own-s1');await settle();
 const chips=t.document.getElementById('location-chips'),input=t.document.getElementById('location-input'),map=activeMap(t,'search-location-map');assert.equal(map.select('city:Solymár'),true);assertInlinePlaceField(t,chips,input);
 const before=chips.innerHTML;
 await editorAction(t,'editor-step-button-1');assert.equal(t.document.getElementById('editor-step-0').hidden,true);
 await editorAction(t,'editor-step-button-0');assert.equal(chips.innerHTML,before);assertInlinePlaceField(t,chips,input);
 removeSelectedPlace(chips,'city:Solymár');assert.equal(t.document.activeElement,input);assert.ok(!chips.innerHTML.includes('data-remove-location="city:Solymár"'));
});

test('home, public map and guest or owned search pickers share permanent in-field selections',async()=>{
 for(const mode of ['home','map','guest','owned']){
  const t=await setup({hosted:mode!=='owned',hash:mode==='map'?'#map-search':mode==='owned'?'':'#landing',mockMaps:true,captureTimers:true});await settle();
  if(mode==='guest')t.ui.startOnboarding('search',null,[]);else if(mode==='owned')t.ui.openEditor('search');await settle();
  const editing=['guest','owned'].includes(mode),chips=t.document.getElementById(editing?'location-chips':'landing-location-chips'),input=t.document.getElementById(editing?'location-input':'landing-location-input');
  assertInlinePlaceField(t,chips,input);assert.equal(chips.innerHTML,'');
  for(const id of ['city:Debrecen','city:Szeged']){if(mode==='home')await choosePublicLocation(t,id);else assert.equal(activeMap(t,editing?'search-location-map':'landing-location-map').select(id),true);}
  assertInlinePlaceField(t,chips,input);assert.equal((chips.innerHTML.match(/data-remove-location=/g)||[]).length,2);
  removeSelectedPlace(chips,'city:Debrecen');assert.equal(t.document.activeElement,input);assert.equal((chips.innerHTML.match(/data-remove-location=/g)||[]).length,1);
 }
});

test('seller campaign fences stale county and geolocation responses and cannot redraw an opened wizard',async()=>{
 let geoResolve;const geo=new Promise(resolve=>{geoResolve=resolve}),pending=[];
 const t=await setup({hosted:true,pathname:'/eladoknak/',detectLandingRegion:()=>geo,fetchLanding:input=>input.region?new Promise(resolve=>pending.push({region:input.region,resolve})):landingFixture()});await settle();
 const select=t.document.getElementById('seller-campaign-region');
 select.value='HU110';select.handlers.change({currentTarget:select});select.value='HU321';select.handlers.change({currentTarget:select});
 assert.equal(pending.length,2);pending[1].resolve(landingFixture('HU321'));await settle();pending[0].resolve(landingFixture('HU110'));await settle();
 assert.equal(select.value,'HU321');assert.match(t.document.getElementById('seller-campaign-results').innerHTML,/Debrecen/);
 geoResolve('HU110');await settle();assert.equal(pending.length,2,'A late coarse location cannot override a manual county');
 select.value='HU110';select.handlers.change({currentTarget:select});assert.equal(pending.length,3);
 await t.click({action:'onboarding-start',kind:'property'});const form=t.document.getElementById('entity-form');assert.ok(form);
 pending[2].resolve(landingFixture('HU110'));await settle();
 assert.equal(t.document.getElementById('entity-form'),form);assert.equal(t.document.getElementById('seller-campaign-showcase'),null);assert.equal(t.ctx.location.hash,'#onboarding');
});

test('direct campaign CTA destinations select the requested anonymous wizard kind before registration',async()=>{
 for(const kind of ['property','search']){
  const t=await setup({hosted:true,hash:'#onboarding?kind='+kind});
  assert.ok(t.document.getElementById('onboarding-page'));assert.equal(t.ctx.location.hash,'#onboarding');assert.equal(t.document.getElementById('hosted-auth-form'),null);
  assert.match(t.document.getElementById('app').innerHTML,new RegExp(kind==='property'?'Milyen ingatlanod van':'Milyen otthonra vágysz'));
  if(kind==='property')assert.equal(storedOnboarding(t).kind,'property');
 }
});


test('direct clean public listing URLs render the same anonymous detail without a fragment or auth interruption',async()=>{
 for(const kind of ['property','search']){
  const key=publicSourceKey(kind,kind==='property'?'a':'b'),pathname=publicListingHelpers.listingHref(kind,key),calls=[];
  const detail={kind,key,sourceKey:key,title:'Közvetlenül megnyitott hirdetés',listing:{title:'Közvetlenül megnyitott hirdetés',type:'Lakás',location:'Debrecen',price:70,maxPrice:80,area:60,rooms:2,images:[]}};
  const t=await setup({hosted:true,pathname,search:'?utm_source=google',fetchPublicListing:async(...args)=>{calls.push(args);return detail;}});
  assert.ok(t.document.getElementById('public-listing'));assert.equal(t.document.getElementById('hosted-auth-form'),null);
  assert.equal(t.ctx.location.pathname,pathname);assert.equal(t.ctx.location.hash,'');assert.equal(t.ctx.location.search,'?utm_source=google');
  assert.equal(calls.length,1);assert.equal(calls[0][0],kind);assert.equal(calls[0][1],key);
  assert.match(t.document.getElementById('app').innerHTML,/Közvetlenül megnyitott hirdetés/);
 }
});

test('received messages are acknowledged only after the exact selected history survives a visible paint',async()=>{
 const t=await setup({captureAnimationFrames:true}),calls=[],markRead=t.model.markRead;
 t.model.markRead=(id,ids,options)=>{calls.push({id,ids:[...ids],signal:options.signal});assert.ok(t.document.getElementById('chat-message-seed-message'));return markRead(id,ids,options);};
 await t.click({page:'matches'});assert.equal(calls.length,0);await t.click({action:'open-chat',id:'m1'});assert.equal(calls.length,0);assert.equal(t.model.matches().find(item=>item.id==='m1').unread,1);
 const form=t.document.getElementById('chat-form');form.dataset.unsaved='true';form.focus();t.runAnimationFrame();await settle();assert.equal(calls.length,0,'The first callback precedes the browser paint');t.runAnimationFrame();await settle();
 assert.deepEqual(calls.map(({id,ids})=>({id,ids})),[{id:'m1',ids:['seed-message']}]);assert.equal(t.model.matches().find(item=>item.id==='m1').unread,0);assert.ok(t.model.matches().find(item=>item.id==='m1').messages[0].readAt);assert.equal(t.document.getElementById('chat-form'),form);assert.equal(t.document.activeElement,form);assert.equal(t.document.getElementById('messages-nav-count').hidden,false);assert.equal(t.document.getElementById('messages-nav-count').classList.contains('is-total'),true);assert.equal(t.document.getElementById('conversation-unread-m1').hidden,true);
 await t.ui.render({preserve:true});t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(calls.length,1);
});

test('a retained chat acknowledges only painted received IDs and preserves newer unpainted arrivals',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),base=local.matches({activeOnly:true})[0],at='2026-12-12T10:00:00Z';
 let rows=[{...base,messages:[{id:'painted-received',senderId:base.partner.id,text:'Látható üzenet',createdAt:at,readAt:null},{id:'painted-sent',senderId:snapshot.user.id,text:'Saját üzenet',createdAt:at,readAt:null}],unread:1}],finish;
 const calls=[],t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/'+base.id,captureAnimationFrames:true,apiOverrides:{getState:()=>snapshot,matches:()=>structuredClone(rows),markRead:async(id,ids,options)=>{calls.push({id,ids:[...ids],signal:options.signal});return await new Promise(resolve=>{finish=resolve;});}}});
 const form=t.document.getElementById('chat-form');form.dataset.unsaved='true';form.focus();rows[0].messages.push({id:'unpainted-arrival',senderId:base.partner.id,text:'Még ki nem rajzolt üzenet',createdAt:at,readAt:null});rows[0].unread=2;snapshot.profileActivity.find(row=>row.kind===snapshot.active.kind&&row.id===snapshot.active.id).unreadMessageCount=2;
 t.runAnimationFrame();t.runAnimationFrame();await settle();assert.deepEqual(calls.map(call=>call.ids),[['painted-received']]);t.ui.openModal('<h2>Másik folyamat</h2>');await t.ui.render({preserve:true});assert.equal(t.document.getElementById('chat-form'),form);assert.equal(t.document.getElementById('chat-message-unpainted-arrival'),null);
 finish({matchId:base.id,unread:0});await settle();assert.equal(t.document.getElementById('messages-nav-count').textContent,'2 új','A cancelled receipt cannot erase the unread snapshot containing a newer arrival');assert.equal(t.document.getElementById('messages-nav-count').hidden,false);assert.equal(t.document.getElementById('conversation-unread-'+base.id).hidden,false);assert.equal(t.document.getElementById('chat-form'),form);assert.equal(t.document.activeElement,form);
 await t.ui.render({preserve:true});t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(calls.length,1,'A retained composer cannot acknowledge history that it has never painted');assert.equal(t.document.getElementById('messages-nav-count').textContent,'2 új','A retained hidden history cannot clear either unread message');
});

test('route, profile, session, modal, notification popup and hidden-document retirement abort pending chat receipts',async context=>{
 for(const retirement of ['route','profile','session','modal','popup','hidden','conversation'])await context.test(retirement,async()=>{
  const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),calls=[];let finish;
  const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/m1',captureAnimationFrames:true,regionStorage:{'otthonra.api':'first-session'},apiOverrides:{getState:()=>local.getState(),matches:options=>local.matches(options),activate:(kind,id)=>local.activate(kind,id),markRead:async(id,ids,options)=>{calls.push({id,ids:[...ids],signal:options.signal});return await new Promise(resolve=>{finish=resolve;});}}});
  t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(calls.length,1);const originalForm=t.document.getElementById('chat-form');
  if(retirement==='route')await t.click({page:'settings'});
  else if(retirement==='profile')await t.click({action:'activate-one',kind:'property',id:'own-p1',activationPage:'messages'});
  else if(retirement==='session'){t.regionStorage.set('otthonra.api','replacement-session');await t.windowEvents.storage({type:'storage',key:'otthonra.api'});await settle();}
  else if(retirement==='modal')t.ui.openModal('<h2>Másik folyamat</h2>');
  else if(retirement==='popup')await t.click({action:'notifications-popup'});
  else if(retirement==='hidden')await emitVisibility(t,'hidden');
  else await t.click({action:'open-chat',id:local.matches({activeOnly:true}).find(item=>item.id!==calls[0].id).id});
  assert.equal(calls[0].signal.aborted,true);const toast=t.document.getElementById('toast').textContent;finish({matchId:calls[0].id,unread:0});await settle();assert.equal(t.document.getElementById('toast').textContent,toast);assert.equal(local.matches().find(item=>item.id===calls[0].id).unread,1,'A late receipt cannot mutate another scope');
  if(['modal','popup','hidden'].includes(retirement))assert.equal(t.document.getElementById('chat-form'),originalForm);
  if(retirement==='hidden'){await emitVisibility(t,'visible');await settle();t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(calls.length,1,'Tab resumption does not replay a cancelled acknowledgement');}
 });
});

test('closing or hiding chat before its paint cannot acknowledge its received history',async context=>{
 for(const retirement of ['route','modal','hidden'])await context.test(retirement,async()=>{
  let calls=0;const t=await setup({captureAnimationFrames:true});t.model.markRead=()=>{calls++;throw new Error('Unpainted messages cannot be read');};await t.click({action:'open-chat',id:'m1'});t.runAnimationFrame();
  if(retirement==='route')await t.click({page:'settings'});else if(retirement==='modal')t.ui.openModal('<h2>Másik folyamat</h2>');else await emitVisibility(t,'hidden');
  t.runAnimationFrame();await settle();assert.equal(calls,0);assert.equal(t.model.matches().find(item=>item.id==='m1').unread,1);
 });
});

test('painted histories acknowledge received messages in sequential bounded batches and leave other matches untouched',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),rows=local.matches({activeOnly:true}),match=rows[0],at='2026-12-12T10:00:00Z';
 match.messages=Array.from({length:1001},(_value,index)=>({id:'received-'+index,senderId:match.partner.id,text:'Üzenet '+index,createdAt:at,readAt:null}));match.messages.push({id:'own-sent',senderId:snapshot.user.id,text:'Saját',createdAt:at,readAt:null});match.unread=1001;
 rows[1].messages=[{id:'another-match',senderId:rows[1].partner.id,text:'Másik beszélgetés',createdAt:at,readAt:null}];rows[1].unread=1;snapshot.profileActivity.find(row=>row.kind===snapshot.active.kind&&row.id===snapshot.active.id).unreadMessageCount=1002;let remaining=1001;const calls=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#messages/chat/'+match.id,captureAnimationFrames:true,apiOverrides:{getState:()=>snapshot,matches:()=>structuredClone(rows),markRead:async(id,ids)=>{calls.push({id,ids:[...ids]});remaining-=ids.length;return {matchId:id,unread:remaining};}}});
 const form=t.document.getElementById('chat-form');t.runAnimationFrame();t.runAnimationFrame();await settle();assert.deepEqual(calls.map(call=>call.ids.length),[500,500,1]);assert.ok(calls.every(call=>call.id===match.id));assert.equal(new Set(calls.flatMap(call=>call.ids)).size,1001);assert.equal(calls.flatMap(call=>call.ids).includes('own-sent'),false);assert.equal(calls.flatMap(call=>call.ids).includes('another-match'),false);assert.equal(t.document.getElementById('messages-nav-count').textContent,'1 új');assert.equal(t.document.getElementById('chat-form'),form);
});

test('resetting the demo retires old message receipts before reused seed IDs return',async()=>{
 const t=await setup({captureAnimationFrames:true});await t.click({action:'open-chat',id:'m1'});t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(t.model.matches().find(item=>item.id==='m1').unread,0);
 await t.click({action:'confirm-reset'});assert.equal(t.model.matches().find(item=>item.id==='m1').unread,1);assert.equal(t.document.getElementById('messages-nav-count').hidden,false);assert.equal(t.ctx.location.hash,'#messages');assert.equal(t.document.getElementById('chat-form'),null,'Reset retires the previous exact thread rather than silently reading it again');t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(t.model.matches().find(item=>item.id==='m1').unread,1,'The reset chat list does not acknowledge the reused seed message');await t.click({action:'open-chat',id:'m1'});t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(t.model.matches().find(item=>item.id==='m1').unread,0,'The reused seed ID is a newly displayed received message after reset');
});

test('no owned profiles show the shared creation choices inline and the header opens them from every workspace page',async()=>{
 for(const archived of [false,true]){
  const raw=accountFixture(raw=>{for(const key of ['properties','searches']){if(archived)raw[key].filter(entity=>entity.ownerId===raw.userId).forEach(entity=>entity.archived=true);else raw[key]=raw[key].filter(entity=>entity.ownerId!==raw.userId);}raw.active={kind:'search',id:null};});
  const t=await setup({initialRaw:raw});let html=t.document.getElementById('app').innerHTML;
  assert.match(html,/discovery-profile-chooser/);assert.match(html,/Mivel induljon a következő fejezet\?/);assert.doesNotMatch(html,/Hozd létre az első profilodat|Új keresés vagy hirdetés/);
  assert.match(html,/data-action="new" data-kind="search"/);assert.match(html,/data-action="new" data-kind="property"/);
  for(const destination of ['discover','properties','searches','incoming','matches','messages','credits','settings']){
   await t.click({page:destination});const control=t.document.getElementById('workspace-profile-switch');assert.equal(control.getAttribute('data-action'),'new-profile');assert.equal(control.getAttribute('aria-label'),'Új profil');
   await t.click({action:'new-profile'});html=t.document.getElementById('modal-root').innerHTML;assert.match(html,/Mivel induljon a következő fejezet\?/);assert.match(html,/data-kind="search"/);assert.match(html,/data-kind="property"/);await t.click({action:'close'});
  }
  await t.click({page:'discover'});for(const kind of ['search','property']){await t.click({action:'new',kind});assert.ok(t.document.getElementById('entity-form'));assert.match(t.document.getElementById('app').innerHTML,new RegExp(kind==='search'?'Milyen otthonra vágysz':'Milyen ingatlanod van'));assert.equal(t.document.currentModal,null);await t.click({action:'editor-cancel'});}
 }
});

test('an existing but inactive owned profile retains profile selection instead of showing the creation chooser',async()=>{
 const raw=accountFixture(raw=>{raw.active={kind:'search',id:null};}),t=await setup({initialRaw:raw});
 assert.equal(t.document.getElementById('workspace-profile-switch').getAttribute('data-action'),'activate');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/discovery-profile-chooser/);assert.match(t.document.getElementById('app').innerHTML,/Válassz aktív profilt/);
});

function assertCreditPackages(html,amounts){assert.deepEqual([...html.matchAll(/data-action="buy" data-amount="(\d+)"/g)].map(match=>Number(match[1])),amounts);assert.match(html,/Kreditekre van szükséged/);assert.match(html,/egyenleged 0 kredit/);}

test('zero-credit interest stays enabled on discovery, incoming and direct listings and offers the same three demo packages without a decision',async()=>{
 const raw=incomingFixture('agent');raw.credits=0;const t=await setup({initialRaw:raw});
 for(const surface of ['discovery','incoming','public']){
  await t.click({page:surface==='incoming'?'incoming':'discover'});
  if(surface==='public'){t.ui.openDetails();await settle();assert.ok(t.document.getElementById('public-listing'));}
  const html=t.document.getElementById('app').innerHTML,action=surface==='discovery'?'like':surface==='incoming'?'incoming-like':'public-listing-decision',button=(html.match(/<button\b[^>]*>/g)||[]).find(markup=>markup.includes(`data-action="${action}"`)&&(surface!=='public'||markup.includes('data-liked="true"')));
  assert.ok(button);assert.doesNotMatch(button,/\sdisabled/);assert.doesNotMatch(html,/nincs elegendő kredited/);
  const before=t.model.getState();await t.click({action,...(surface==='incoming'?{kind:'property',id:'p1'}:surface==='public'?{liked:'true'}:{})});
  const popup=t.document.getElementById('modal-root').innerHTML;assertCreditPackages(popup,[20,60,150]);for(const amount of [20,60,150])assert.ok(popup.includes(creditPricing.formatCreditPrice(amount)),`The ${amount}-credit package uses the centrally configured price`);assert.match(popup,/demókrediteket ad/);assert.deepEqual(t.model.getState(),before);await t.click({action:'close'});
  if(surface==='public'){await t.click({action:'public-listing-back'});await settle();}
 }
 await t.click({action:'like'});await t.click({action:'buy',amount:'60'});assert.match(t.document.getElementById('modal-root').innerHTML,/60 demókredit hozzáadása/);const count=t.model.getState().decisions.length;await t.click({action:'confirm-buy',amount:'60'});assert.equal(t.model.getState().credits,60);assert.equal(t.model.getState().decisions.length,count);
});

test('insufficient-credit popup keeps the actual hosted test and Stripe package flows and prices',async()=>{
 for(const environment of ['test','production']){
  const raw=incomingFixture('agent');raw.credits=0;const t=await setup({hosted:true,authenticated:true,environment,initialRaw:raw});
  const before=t.model.getState();await t.click({action:'like'});let popup=t.document.getElementById('modal-root').innerHTML;
  assertCreditPackages(popup,environment==='test'?[20,50,100]:[20,60,150]);assert.deepEqual(t.model.getState(),before);
  if(environment==='test'){assert.match(popup,/tesztkreditek ingyenesek/);assert.doesNotMatch(popup,/Stripe/);for(const amount of [20,60,150])assert.ok(!popup.includes(creditPricing.formatCreditPrice(amount)),'Free hosted test credits do not advertise a monetary charge');await t.click({action:'buy',amount:'50'});assert.match(t.document.getElementById('modal-root').innerHTML,/data-action="confirm-test-credits" data-amount="50"/);}
  else{assert.match(popup,/Stripe/);assert.ok(popup.includes('ár '+creditPricing.formatCreditPrice(20)));await t.click({action:'buy',amount:'60'});popup=t.document.getElementById('modal-root').innerHTML;assert.match(popup,/data-action="checkout" data-amount="60"/);assert.doesNotMatch(popup,/confirm-buy|confirm-test-credits/);}
  assert.deepEqual(t.model.getState(),before);
 }
});

test('incoming and matched criteria use role-aware headings while card links preserve contextual Back navigation',async()=>{
 for(const matched of [false,true]){
  const t=await setup({initialRaw:matched?undefined:incomingFixture()});await t.click({page:matched?'matches':'incoming'});
  const row=matched?t.model.matches({activeOnly:true})[0]:null,item=matched?row.property:t.model.incomingLikes().items[0],before=t.model.getState(),route=t.ctx.location.hash;
  await t.click({action:'connection-score',kind:item.kind||'property',id:item.id,...(matched?{matchId:row.id}:{})});const html=t.document.getElementById('modal-root').innerHTML,href=publicListingHelpers.listingHref(item.kind||'property',item.publicListingKey);
  const score=matched?row.score:item.score;assert.ok(html.includes(`${score}% egyezés a keresési feltételeiddel`));assert.doesNotMatch(html,/connection-score-title-link|connection-score-summary/);assert.ok(!html.includes(`href="${href}"`),'Criteria popups contain no advertisement title or detail link');await t.click({action:'close'});
  await t.click(matched?{action:'matched-details',id:row.id}:{action:'incoming-details',kind:item.kind,id:item.id});await settle();assert.equal(t.ctx.location.pathname,href);assert.ok(t.document.getElementById('public-listing'));assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.deepEqual(t.model.getState(),before);
  await t.click({action:'public-listing-back'});await settle();assert.equal(t.ctx.location.hash,route);assert.deepEqual(t.model.getState(),before);
 }
});

test('server 402 on every interest surface refreshes the balance, offers packages and releases the write guard without replay',async()=>{
 for(const surface of ['discovery','incoming','public']){
  const raw=incomingFixture('agent');raw.credits=24;const persisted=createModel({getItem:()=>JSON.stringify(raw),setItem:()=>{}}).getState(),calls=[],topups=[];
  const t=await setup({hosted:true,authenticated:true,initialRaw:raw,apiOverrides:{getState:async()=>structuredClone(persisted),decide:async(...args)=>{calls.push(args);persisted.credits=0;throw Object.assign(new Error('Nincs elegendő kredited.'),{status:402});},buyDemoCredits:async amount=>{topups.push(amount);persisted.credits+=amount;return{credits:persisted.credits};}}});
  if(surface==='incoming')await t.click({page:'incoming'});if(surface==='public'){t.ui.openDetails();await settle();}
  const before=structuredClone(persisted);await t.click(surface==='incoming'?{action:'incoming-like',kind:'property',id:'p1'}:surface==='public'?{action:'public-listing-decision',liked:'true'}:{action:'like'});
  assertCreditPackages(t.document.getElementById('modal-root').innerHTML,[20,50,100]);assert.equal(calls.length,1);assert.deepEqual(persisted.decisions,before.decisions);assert.deepEqual(persisted.ledger,before.ledger);assert.equal(persisted.credits,0);
  if(surface==='public')for(const button of t.document.querySelectorAll('[data-action="public-listing-decision"]'))assert.equal(button.disabled,false);
  await t.click({action:'buy',amount:'20'});await t.click({action:'confirm-test-credits',amount:'20'});assert.deepEqual(topups,[20],'A rejected decision releases the write guard for an explicit purchase');assert.equal(persisted.credits,20);assert.equal(calls.length,1,'A top-up never automatically replays the rejected interest');
 }
});

test('a late insufficient-credit rejection cannot replace a newer dialog or navigate a changed route',async()=>{
 for(const changed of ['dialog','route']){
  let reject;const raw=incomingFixture('agent'),t=await setup({hosted:true,authenticated:true,initialRaw:raw,apiOverrides:{decide:()=>new Promise((_resolve,fail)=>{reject=fail;})}});
  const sending=t.click({action:'like'});await settle();
  if(changed==='route')await t.click({page:'settings'});
  t.ui.openModal('<h2>Másik folyamat</h2>');const modal=t.document.querySelector('.modal'),route=t.ctx.location.hash;
  reject(Object.assign(new Error('Nincs elegendő kredited.'),{status:402}));await sending;assert.equal(t.document.querySelector('.modal'),modal);assert.match(t.document.getElementById('modal-root').innerHTML,/Másik folyamat/);assert.equal(t.ctx.location.hash,route);
 }
});

test('all navigation activity prioritizes active new, inactive new, active total and inactive total without extra reads',async()=>{
 const snapshot=createModel({getItem:()=>null,setItem(){}}).getState();let calls=0;
 const assign=(row,fresh,total)=>Object.assign(row,{unseenIncomingLikeCount:fresh,pendingIncomingLikeCount:total,unreadMessageCount:fresh,conversationCount:total,unseenMatchCount:fresh,totalMatchCount:total});
 for(const row of snapshot.profileActivity)assign(row,0,0);
 const active=snapshot.profileActivity.find(row=>row.kind===snapshot.active.kind&&row.id===snapshot.active.id),other=snapshot.profileActivity.find(row=>row.id==='own-s2');assign(active,2,5);assign(other,7,9);
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:()=>structuredClone(snapshot),matches:()=>{calls++;throw new Error('Badge-only pages must not fetch conversations');},incomingLikes:()=>{calls++;throw new Error('Badge-only pages must not fetch pending cards');}}});
 for(const [ownNew,ownTotal,otherNew,otherTotal,count,fresh,inactive]of [[2,5,7,9,2,true,false],[0,5,7,9,7,true,true],[0,5,0,9,5,false,false],[0,0,0,9,9,false,true],[0,0,0,0,0,false,true]]){
  assign(active,ownNew,ownTotal);assign(other,otherNew,otherTotal);await t.ui.render({preserve:true});
  for(const id of ['incoming','messages','matches']){const badge=t.document.getElementById(id+'-nav-count'),text=badge.textContent||t.document.html.match(new RegExp('id="'+id+'-nav-count"[^>]*>([^<]*)'))?.[1]||'';assert.equal(badge.hidden,!count);assert.equal(text,count?`${count}${fresh?' új':''}`:'');assert.equal(badge.classList.contains(fresh?'is-new':'is-total'),true);assert.equal(badge.classList.contains(inactive?'is-inactive':'is-active'),true);if(count)assert.match(t.document.getElementById(id+'-nav-button').getAttribute('aria-label'),inactive?/más profiljaidhoz/:/aktív profilodhoz/);}
 }
 assert.equal(calls,0);
});

test('notification badges prefer new purple events and retain muted-purple unread totals after a menu visit',async()=>{
 const snapshot=createModel({getItem:()=>null,setItem(){}}).getState();snapshot.newNotificationCount=3;snapshot.unreadNotificationCount=8;
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:()=>structuredClone(snapshot)}});
 for(const [fresh,total,text]of [[3,8,'3 új'],[0,8,'8'],[0,0,'']]){
  snapshot.newNotificationCount=fresh;snapshot.unreadNotificationCount=total;snapshot.notificationLastVisitAt=fresh?null:'2026-12-13T10:00:00Z';await t.ui.render({preserve:true});
  for(const id of ['notifications-nav-count','notifications-top-count']){const expected=id==='notifications-top-count'&&!fresh?'':text,badge=t.document.getElementById(id),label=badge.textContent||t.document.html.match(new RegExp('id="'+id+'"[^>]*>([^<]*)'))?.[1]||'';assert.equal(label,expected);assert.equal(badge.hidden,!expected);assert.equal(badge.classList.contains('is-notification'),true);if(expected)assert.equal(badge.classList.contains(fresh?'is-new':'is-total'),true);}
 }
});

test('retained direct selection of an already active activity profile remains a no-op',async context=>{
 for(const category of ['incoming','matches','messages'])await context.test(category,async()=>{
  const local=createModel({getItem:()=>JSON.stringify(incomingFixture()),setItem(){} }),calls=[],snapshot=local.getState();const t=await setup({hosted:true,authenticated:true,hash:'#'+category,apiOverrides:{getState:()=>{calls.push('state');return local.getState();},activate:()=>{calls.push('activate');},incomingLikes:options=>{calls.push('incoming');return local.incomingLikes(options);},matches:options=>{calls.push('messages');return local.matches(options);},matchesPage:()=>{calls.push('matches');return {active:snapshot.active,items:[],total:0,hasMore:false,nextCursor:null,snapshotAt:new Date().toISOString()};}}});
  const before=[...calls],html=t.document.getElementById('app').innerHTML,route=t.ctx.location.hash,toast=t.document.getElementById('toast').textContent,target={dataset:{action:'activate-one',...snapshot.active,activationPage:category},classList:{contains:name=>name==='message-profile-card'}};target.closest=selector=>selector==='[data-page],[data-action]'||selector==='.message-profile-card'?target:null;await t.document.handlers.click({target,preventDefault(){}});assert.deepEqual(calls,before);assert.equal(t.document.getElementById('app').innerHTML,html);assert.equal(t.ctx.location.hash,route);assert.equal(t.document.getElementById('toast').textContent,toast);assert.equal(t.document.getElementById('active-profile-progress'),null);
 });
});

test('selecting the already active profile closes any category picker without reads, activation, progress or redraw',async context=>{
 for(const category of ['incoming','matches','messages'])await context.test(category,async()=>{
  const local=createModel({getItem:()=>null,setItem(){}}),calls=[];
  const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getState:()=>{calls.push('state');return local.getState();},activate:()=>{calls.push('activate');},matches:()=>{calls.push('matches');return [];},incomingLikes:()=>{calls.push('incoming');return {active:local.getState().active,items:[],total:0,offset:0,limit:50,hasMore:false};}}});
  const form=t.document.getElementById('profile-form'),name=t.document.getElementById('f-name');name.value='Megőrzött félkész név';name.focus();t.ui.openMessageProfiles(category);assert.ok(t.document.getElementById('modal-root').innerHTML.includes('data-activity-page="'+category+'"'));const before=calls.length,route=t.ctx.location.hash,app=t.document.getElementById('app').innerHTML;
  const popup=t.document.currentModal,target={dataset:{action:'activate-one',...local.getState().active,activationPage:category},closest:selector=>selector==='.message-profile-popup'?popup:selector==='[data-action], [data-page]'||selector==='[data-action],[data-page]'||selector==='[data-page],[data-action]'?target:null};await t.document.handlers.click({target,preventDefault(){}});assert.equal(calls.length,before);assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.equal(t.document.getElementById('profile-form'),form);assert.equal(name.value,'Megőrzött félkész név');assert.equal(t.document.getElementById('app').innerHTML,app);assert.equal(t.ctx.location.hash,route);assert.equal(t.document.getElementById('active-profile-progress'),null);
 });
});

test('incoming views acknowledge only painted IDs after two frames without answering requests or rereading the account',async()=>{
 const raw=incomingFixture();for(const decision of raw.decisions)if(decision.searchId!=='own-s1')decision.recipientSeenAt='2026-12-13T09:00:00Z';const t=await setup({initialRaw:raw,captureAnimationFrames:true}),calls=[],mark=t.model.markIncomingLikesSeen,before=t.model.getState();t.model.markIncomingLikesSeen=async(kind,id,ids,options)=>{calls.push({kind,id,ids:[...ids]});const result=await mark(kind,id,ids,options);return {...result,items:[...result.items,{id:'unpainted-foreign-id',seenAt:'2026-12-13T10:00:00Z'}]};};
 await t.click({page:'incoming'});assert.equal(calls.length,0);const incoming=t.model.incomingLikes().items,ids=incoming.map(item=>item.incomingDecisionId);assert.equal(ids.length,2);t.runAnimationFrame();await settle();assert.equal(calls.length,0);t.runAnimationFrame();await settle();assert.deepEqual(calls,[{...before.active,ids}]);
 assert.ok(!t.ui.getIncomingSeenReceipts().some(([id])=>id==='unpainted-foreign-id'),'Unpainted response IDs cannot enter the acknowledgement journal');const after=t.ui.getModelState(),row=after.profileActivity.find(item=>item.id===before.active.id);assert.equal(row.pendingIncomingLikeCount,2);assert.equal(row.unseenIncomingLikeCount,0);assert.equal(after.credits,before.credits);assert.deepEqual(t.model.getState().decisions,before.decisions);assert.deepEqual(after.notifications,before.notifications);const badge=t.document.getElementById('incoming-nav-count');assert.equal(badge.hidden,false);assert.equal(badge.classList.contains('is-total'),true);
 await t.ui.render({preserve:true});t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(calls.length,1,'Durable first views never repeat their acknowledgement');
});

test('incoming receipts ignore unpainted IDs and retire on route, profile, modal or hidden-document changes',async context=>{
 for(const fence of ['route','profile','modal','hidden'])for(const sent of [false,true])await context.test(fence+(sent?' during receipt':' before paint'),async()=>{
  const t=await setup({initialRaw:incomingFixture(),captureAnimationFrames:true}),calls=[],before=t.model.getState();let finish;
  t.model.markIncomingLikesSeen=(kind,id,ids,options)=>{calls.push({kind,id,ids:[...ids],signal:options.signal});return new Promise(resolve=>{finish=()=>resolve({items:[...ids.map(id=>({id,seenAt:'2026-12-13T10:00:00Z'})),{id:'unpainted-foreign-id',seenAt:'2026-12-13T10:00:00Z'}],activity:{kind,id,unseenIncomingLikeCount:0}});});};
  await t.click({page:'incoming'});if(sent){t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(calls.length,1);}
  if(fence==='route')await t.click({page:'settings'});else if(fence==='profile')await t.click({action:'activate-one',kind:'search',id:'own-s2'});else if(fence==='modal')t.ui.openModal('<h2>Másik feladat</h2>');else{t.document.visibilityState='hidden';t.document.hidden=true;await t.document.handlers.visibilitychange({type:'visibilitychange'});}
  const snapshot=structuredClone(t.ui.getModelState().profileActivity);if(sent){finish();await settle();}else{t.runAnimationFrame();t.runAnimationFrame();await settle();assert.ok(calls.every(call=>call.id!==before.active.id),'The retired profile cannot send a pending receipt');}
  assert.deepEqual(t.ui.getModelState().profileActivity,snapshot,'Retired receipts cannot alter another view or active profile');assert.equal(t.ui.getModelState().credits,before.credits);assert.deepEqual(t.model.getState().decisions,before.decisions);assert.ok(!t.document.querySelectorAll('[data-incoming-decision-id]').some(element=>element.dataset.incomingDecisionId==='unpainted-foreign-id'));
 });
});

test('match-seen receipts acknowledge only the painted match snapshot and leave later matches and messages unseen',async()=>{
 const t=await setup({captureAnimationFrames:true}),calls=[],markSeen=t.model.markMatchesSeen;
 t.model.markMatchesSeen=(ids,options)=>{calls.push({ids:[...ids],signal:options.signal});return markSeen(ids,options);};
 assert.equal(calls.length,0);await t.click({page:'matches'});const rows=t.model.matches({activeOnly:true});assert.equal(calls.length,0);t.runAnimationFrame();await settle();assert.equal(calls.length,0);t.runAnimationFrame();await settle();
 assert.deepEqual(calls.map(call=>call.ids),[rows.map(row=>row.id)]);assert.ok(t.model.matches({activeOnly:true}).every(row=>row.seenAt));assert.equal(t.document.getElementById('matches-nav-count').hidden,false);assert.equal(t.document.getElementById('matches-nav-count').classList.contains('is-total'),true);assert.equal(t.model.matches().find(row=>row.id==='m1').unread,1);assert.equal(t.document.getElementById('messages-nav-count').hidden,false);
 await t.ui.render({preserve:true});t.runAnimationFrame();t.runAnimationFrame();await settle();assert.equal(calls.length,1,'Viewing the same first-seen receipts never posts again');
});

test('retired match views cannot send or apply unseen-match receipts after a route or profile change',async context=>{
 for(const pending of [false,true])await context.test(pending?'pending receipt':'before paint',async()=>{
  const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),calls=[];let finish;
  const t=await setup({hosted:true,authenticated:true,hash:'#matches',captureAnimationFrames:true,apiOverrides:{getState:()=>local.getState(),matches:options=>local.matches(options),markMatchesSeen:async(ids,options)=>{calls.push({ids:[...ids],signal:options.signal});return await new Promise(resolve=>{finish=resolve;});}}});
  t.runAnimationFrame();if(pending){t.runAnimationFrame();await settle();assert.equal(calls.length,1);}
  await t.click({page:'settings'});const summary=structuredClone(t.ui.getModelState().profileActivity);t.runAnimationFrame();await settle();
  if(pending){assert.equal(calls[0].signal.aborted,true);finish({items:calls[0].ids.map(id=>({id,seenAt:'2026-12-12T10:00:00Z'}))});await settle();assert.deepEqual(t.ui.getModelState().profileActivity,summary);}
  else assert.equal(calls.length,0);
 });
});

test('an existing property connection blocks another owned search and preserves contact actions without naming the other owned profile',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),match=local.matches().find(row=>row.id==='m1'),original=local.getState().searches.find(row=>row.id==='own-s1'),decisions=[],views=[];let connectionReads=0;
 local.saveEntity('search',{...original,title:'Másik keresésem ugyanahhoz az ingatlanhoz'},'own-s2');local.activate('search','own-s2');const before=local.getState(),connection=local.getListingConnection('property',match.property.publicListingKey),blocked=local.getListingContext('property',match.property.publicListingKey);
 assert.equal(blocked.canDecide,false);assert.equal(blocked.unavailableReason,'already_connected');assert.equal(blocked.matchId,null);assert.equal(blocked.existingConnection.matchId,'m1');
 const t=await setup({hosted:true,authenticated:true,hash:'#listing/property/'+match.property.publicListingKey,captureAnimationFrames:true,apiOverrides:{getState:()=>local.getState(),getListingContext:(kind,key)=>local.getListingContext(kind,key),getListingConnection:()=>{connectionReads++;throw new Error('The context already carries the authorized existing connection');},decide:(...args)=>{decisions.push(args);return local.decide(...args);},markMatchesSeen:(ids,options)=>{views.push([...ids]);return local.markMatchesSeen(ids,options);},matches:()=>{throw new Error('A contact context never hydrates a broad inbox');}}});
 await settle();const html=t.document.getElementById('app').innerHTML;assert.equal((html.match(/data-action="public-listing-decision"/g)||[]).length,0);assert.match(html,/public-listing-mutual-dock/);assert.ok(html.includes('data-action="public-listing-open-chat" data-id="m1"'));assert.equal(connectionReads,0,'Existing contact metadata avoids a redundant optional lookup');
 const notice=t.document.getElementById('public-listing-connection-context');assert.ok(notice);assert.doesNotMatch(html,/public-listing-other-connection|A másik kereséseddel/);assert.ok(!html.includes(original.title),'The already connected own profile is not repeated as an explanation');assert.ok(html.includes('data-action="public-listing-contact-info"'));assert.deepEqual(local.getState().active,before.active);assert.deepEqual(decisions,[]);
 assert.deepEqual(views,[]);t.runAnimationFrame();t.runAnimationFrame();await settle();assert.deepEqual(views,[['m1']],'The displayed contact surfaces deduplicate their one actual match acknowledgement');assert.equal(t.ui.getModelState().profileActivity.find(row=>row.id==='own-s2').unseenMatchCount,0);
 await t.click({action:'public-listing-contact-info'});const popup=t.document.getElementById('modal-root').innerHTML;assert.doesNotMatch(popup,/contact-own-profile-context/);assert.ok(!popup.includes(original.title),'The contact popup does not name another own profile');assert.ok(popup.includes(connection.contact.email));assert.ok(popup.includes('data-action="owner-popup-open-chat" data-id="m1"'));assert.deepEqual(local.getState().active,before.active);t.ui.closeModal();
 const credits=local.getState().credits;for(const liked of ['false','true'])await t.click({action:'public-listing-decision',liked});assert.equal(decisions.length,0,'Stale or forged decision controls cannot start another interest');assert.equal(local.getState().credits,credits);assert.deepEqual(local.getState().active,before.active);assert.ok(local.matches().some(row=>row.id==='m1'&&row.search.id==='own-s1'));
 assert.throws(()=>local.decide(blocked.item,true,{listingKey:match.property.publicListingKey}),/kapcsolat|kapcsolód|érdeklődés|connected/i,'The demo business rule also rejects a direct bypass');
});

test('a search already connected to an owner opens the actual prior pair when another property of that owner is viewed',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),match=local.matches().find(row=>row.id==='m1'),original=local.getState().searches.find(row=>row.id==='own-s1');let connectionReads=0,sends=0;
 local.saveEntity('search',{...original,title:'Másik, önálló keresésem'},'own-s2');local.activate('search','own-s2');const target=local.feed({includeApproximate:true}).find(row=>row.ownerId===match.property.ownerId&&row.id!==match.property.id);assert.ok(target,'The same owner has another distinct property');local.activate('search','own-s1');const before=local.getState(),blocked=local.getListingContext('property',target.publicListingKey);
 assert.equal(blocked.canDecide,false);assert.equal(blocked.unavailableReason,'already_connected');assert.equal(blocked.matchId,null);assert.equal(blocked.existingConnection.property.id,match.property.id);assert.equal(blocked.existingConnection.searchRequest.id,'own-s1');assert.equal(local.getListingConnection('property',target.publicListingKey).connected,false,'The viewed property is not itself the matched listing');
 const t=await setup({hosted:true,authenticated:true,hash:'#listing/property/'+target.publicListingKey,apiOverrides:{getState:()=>local.getState(),getListingContext:(kind,key)=>local.getListingContext(kind,key),getListingConnection:()=>{connectionReads++;return {connected:false};},decide:()=>{sends++;throw new Error('Blocked pairs cannot send a decision');}}});
 await settle();const html=t.document.getElementById('app').innerHTML;assert.equal(connectionReads,0);assert.match(html,/public-listing-mutual-dock/);assert.ok(html.includes('data-action="public-listing-open-chat" data-id="m1"'));assert.equal((html.match(/data-action="public-listing-decision"/g)||[]).length,0);assert.deepEqual(local.getState().active,before.active);
 await t.click({action:'public-listing-contact-info'});const popup=t.document.getElementById('modal-root').innerHTML;assert.ok(!popup.includes(match.property.title),'A person popup contains no related listing context');assert.ok(!popup.includes(original.title));assert.ok(popup.includes('data-action="owner-popup-open-chat" data-id="m1"'));assert.doesNotMatch(popup,/contact-own-profile-context/);t.ui.closeModal();await t.click({action:'public-listing-decision',liked:'true'});assert.equal(sends,0);assert.equal(local.getState().credits,before.credits);
});

test('an active matched context wins over a newer match on another owned profile without borrowing its read or unread state',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),match=local.matches().find(row=>row.id==='m1'),connection=local.getListingConnection('property',match.property.publicListingKey),other=local.getState().searches.find(row=>row.id==='own-s2'),views=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#listing/property/'+match.property.publicListingKey,captureAnimationFrames:true,apiOverrides:{getState:()=>local.getState(),getListingContext:(kind,key)=>local.getListingContext(kind,key),getListingConnection:()=>({...connection,matchId:'other-newer-match',searchRequest:{id:other.id,title:other.title,publicListingKey:other.publicListingKey},seenAt:'2030-01-01T10:00:00Z',unread:999}),markMatchesSeen:(ids,options)=>{views.push([...ids]);return local.markMatchesSeen(ids,options);},matches:()=>{throw new Error('The active context identifies its exact existing pair without a broad match read');}}});
 await settle();const html=t.document.getElementById('app').innerHTML;assert.match(html,/public-listing-mutual-dock/);assert.ok(html.includes('data-action="public-listing-open-chat" data-id="m1"'));assert.doesNotMatch(html,/other-newer-match|999 olvasatlan|>999<|public-listing-other-connection/);assert.equal((html.match(/data-action="public-listing-decision"/g)||[]).length,0);
 t.runAnimationFrame();t.runAnimationFrame();await settle();assert.deepEqual(views,[['m1']],'The displayed active match uses its own unknown receipt state rather than the other match’s seenAt');assert.equal(local.getState().active.id,'own-s1');assert.equal(t.ui.getModelState().profileActivity.find(row=>row.id==='own-s1').unseenMatchCount,3,'An unknown receipt cannot invent a decrement from the other match’s seen state');
 await t.click({action:'public-listing-contact-info'});const popup=t.document.getElementById('modal-root').innerHTML;assert.ok(popup.includes('data-action="owner-popup-open-chat" data-id="m1"'));assert.doesNotMatch(popup,/contact-own-profile-context/);assert.ok(!popup.includes(connection.searchRequest.title));assert.ok(!popup.includes(other.title));
});

test('public mutual views preserve unrelated unseen matches when their own match was already seen or its state is unknown',async context=>{
 for(const legacy of [false,true])for(const inactive of [false,true])await context.test((legacy?'unknown receipt state':'known first seen')+(inactive?' with inactive owner profile':''),async()=>{
  const local=createModel({getItem:()=>null,setItem(){}}),match=local.matches().find(row=>row.id==='m1');local.markMatchesSeen(['m1','m3']);if(inactive)local.activate('search','own-s2');
  const snapshot=local.getState(),summary=structuredClone(snapshot.profileActivity),calls=[],key=match.property.publicListingKey;
  const t=await setup({hosted:true,authenticated:true,hash:'#listing/property/'+key,captureAnimationFrames:true,apiOverrides:{getState:()=>local.getState(),getListingContext:(kind,key)=>{const context=local.getListingContext(kind,key);if(legacy&&context.existingConnection)delete context.existingConnection.seenAt;return context;},getListingConnection:(kind,key)=>{const connection=local.getListingConnection(kind,key);if(legacy)delete connection.seenAt;return connection;},markMatchesSeen:(ids,options)=>{calls.push([...ids]);return local.markMatchesSeen(ids,options);},matches:()=>{throw new Error('Public viewed-state uses its bounded existing connection projection');}}});
  await settle();assert.ok(t.document.getElementById('public-listing'));t.runAnimationFrame();t.runAnimationFrame();await settle();
  assert.equal(calls.length,legacy?1:0);assert.deepEqual(t.ui.getModelState().profileActivity,summary);assert.equal(t.ui.getModelState().profileActivity.find(row=>row.id==='own-s1').unseenMatchCount,1);
 });
});

test('obsolete landing region reads abort without replacing a newer region or authentication form',async()=>{
 let release;let pending=new Promise(resolve=>{release=resolve;});const t=await setup({hosted:true,pathname:'/eladoknak/',fetchLanding:input=>input.region==='HU321'?pending:landingFixture(input.region)});
 let select=t.document.getElementById('seller-campaign-region');select.value='HU321';select.handlers.change({currentTarget:select});await settle();const obsolete=t.landingSignals.at(-1);assert.equal(obsolete.aborted,false);
 select=t.document.getElementById('seller-campaign-region');select.value='HU232';select.handlers.change({currentTarget:select});await settle();assert.equal(obsolete.aborted,true);release(landingFixture('HU321'));await settle();assert.equal(t.document.getElementById('seller-campaign-region').value,'HU232');assert.match(t.document.getElementById('app').innerHTML,/Somogy/);
 pending=new Promise(resolve=>{release=resolve;});select=t.document.getElementById('seller-campaign-region');select.value='HU321';select.handlers.change({currentTarget:select});await settle();const leaving=t.landingSignals.at(-1);await t.click({action:'auth-mode',mode:'register'});assert.equal(leaving.aborted,true);release(landingFixture('HU321'));await settle();assert.ok(t.document.getElementById('hosted-auth-form'));assert.equal(t.ctx.location.hash,'#register');
});

test('authenticated creation keeps the editable draft after a failed preflight and saves the latest corrected fields once',async()=>{
 const data={title:'Az első cím a mentés előtt',description:'Az eredeti leírás.',type:'Lakás',locationIds:['city:Debrecen'],minPrice:null,maxPrice:90,minArea:40,maxArea:null,minRooms:null,maxRooms:3};
 const draft=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('search',data,{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:false,completedSteps:[0,1,2,3,4]}}),{step:5}),local=createModel({getItem:()=>null,setItem(){}}),before=local.getState(),requests=[];let failPreflight=false;
 const t=await setup({hosted:true,authenticated:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{getState:()=>{if(failPreflight){failPreflight=false;throw apiError('A fiók ellenőrzése átmenetileg nem érhető el.',503);}return local.getState();},saveEntity:async(kind,payload,id,options)=>{requests.push({kind,payload:structuredClone(payload),id,receipt:options.creationRequestId});return local.saveEntity(kind,payload,id,options);}}});
 const form=t.document.getElementById('entity-form');failPreflight=true;await submitEditor(t);await settle();
 assert.equal(requests.length,0,'A failed authenticated lookup cannot start creation');assert.equal(t.document.getElementById('entity-form'),form);assert.equal(t.ctx.location.hash,'#onboarding');assert.equal(t.document.getElementById('hosted-auth-form'),null);assert.match(t.document.getElementById('editor-save-status').textContent,/A fiók ellenőrzése/);assert.equal(t.document.getElementById('editor-save').disabled,false);
 const editable=storedOnboarding(t);assert.equal(editable.phase,'editing');assert.equal(editable.id,draft.id);assert.equal(editable.creationRequestId,draft.creationRequestId);assert.equal(editable.completedData,undefined);
 const corrected={title:'A javított cím a második próbánál',description:'A hiba után átírt leírás.'};
 for(const [name,value]of Object.entries(corrected)){const input=t.document.getElementById('f-'+name);input.value=value;formInputEvent(t,input,'input');}
 assert.equal(storedOnboarding(t).data.title,corrected.title);assert.equal(storedOnboarding(t).data.description,corrected.description);await submitEditor(t);await settle();
 assert.equal(requests.length,1);assert.equal(requests[0].kind,'search');assert.equal(requests[0].id,undefined);assert.equal(requests[0].receipt,draft.creationRequestId);assert.equal(requests[0].payload.title,corrected.title);assert.equal(requests[0].payload.description,corrected.description);assert.equal(t.connected.length,0,'Direct authenticated retry never submits registration');assert.equal(t.document.getElementById('hosted-auth-form'),null);assert.equal(storedOnboarding(t),null);assert.equal(t.ctx.location.hash,'#searches');
 const saved=local.getState().searches.find(item=>item.title===corrected.title);assert.ok(saved);assert.equal(saved.description,corrected.description);assert.deepEqual(local.getState().active,before.active);assert.equal(local.getState().credits,before.credits);assert.match(t.document.getElementById('modal-root').innerHTML,/Elkészült a keresésed/);assert.ok(t.document.getElementById('modal-root').innerHTML.includes('data-action="discover-search" data-id="'+saved.id+'"'));
});

test('a late authenticated creation rejection preserves its keyed draft without replacing the newly opened view',async context=>{
 for(const status of [503,400])await context.test('HTTP '+status,async()=>{
  const data={title:'Függő mentés az előző nézetből',description:'A rögzített adatok maradjanak meg.',type:'Lakás',locationIds:['city:Debrecen'],minPrice:null,maxPrice:90,minArea:40,maxArea:null,minRooms:null,maxRooms:3};
  const draft=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('search',data,{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:false,completedSteps:[0,1,2,3,4]}}),{step:5}),local=createModel({getItem:()=>null,setItem(){}}),before=local.getState(),requests=[];let rejectSave;
  const t=await setup({hosted:true,authenticated:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft),'otthonra.api':'same-authenticated-session'},apiOverrides:{getState:()=>local.getState(),saveEntity:(kind,payload,id,options)=>{requests.push({kind,payload:structuredClone(payload),id,receipt:options.creationRequestId});return new Promise((_resolve,reject)=>{rejectSave=reject;});}}});
  const pending=submitEditor(t);await settle();assert.equal(requests.length,1);assert.ok(t.document.getElementById('onboarding-save-panel'));const frozen=storedOnboarding(t);assert.equal(frozen.phase,'saving');assert.equal(frozen.creationRequestId,draft.creationRequestId);assert.equal(frozen.ownerId,before.user.id);
  await t.click({page:'settings'});const settings=t.document.getElementById('profile-form'),name=t.document.getElementById('f-name');assert.ok(settings);name.value='Az új nézet még nem mentett neve';formInputEvent(t,name,'input');
  rejectSave(apiError('Az előző mentés válasza hibával érkezett.',status));await pending;await settle();
  assert.equal(t.ctx.location.hash,'#settings');assert.equal(t.document.getElementById('profile-form'),settings,'A rejected previous write cannot replace the current settings form');assert.equal(t.document.getElementById('f-name'),name);assert.equal(name.value,'Az új nézet még nem mentett neve');assert.equal(t.document.getElementById('onboarding-save-panel'),null);assert.equal(t.document.getElementById('hosted-auth-form'),null);assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.deepEqual(storedOnboarding(t),frozen,'The frozen payload and creation receipt remain available for explicit recovery');assert.equal(t.regionStorage.get('otthonra.api'),'same-authenticated-session');assert.equal(requests.length,1);assert.equal(requests[0].receipt,draft.creationRequestId);assert.deepEqual(local.getState().active,before.active);assert.equal(local.getState().credits,before.credits);assert.equal(local.getState().searches.length,before.searches.length);
 });
});

test('owned editors retain their native form and step across unrelated guest draft storage and page restoration',async context=>{
 for(const phase of ['editing','awaiting-auth','saving'])await context.test(phase,async()=>{
  const local=createModel({getItem:()=>null,setItem(){}}),before=local.getState(),saves=[];
  const t=await setup({hosted:true,authenticated:true,hash:'#editor/search/own-s1',apiOverrides:{userId:before.user.id,getState:async()=>local.getState(),saveEntity:async(...args)=>{saves.push(args);return local.saveEntity(...args);}}});
  const form=t.document.getElementById('entity-form');assert.ok(form);assert.equal(form.dataset.editing,'true');await advanceEditor(t,3);
  const title=t.document.getElementById('f-title'),description=t.document.getElementById('f-description');title.value='A saját szerkesztés még nem mentett címe';description.value='A saját szerkesztés nyers mezőértéke maradjon meg.';
  const listeners=Object.fromEntries(['pointerdown','focusin'].map(type=>[type,t.document.listenerCount(type)]));
  let guest=onboardingHelpers.createDraft('search',{title:'Másik lapon kitöltött vendégkeresés',description:'Az önálló vendégpiszkozat.',type:'Lakás',locationIds:['city:Szeged'],minPrice:null,maxPrice:70,minArea:45,maxArea:null,minRooms:null,maxRooms:3},{editor:{locations:[getLocation('city:Szeged')],titleGenerated:false}});
  if(phase!=='editing')guest=onboardingHelpers.prepareDraftForAuth(guest);if(phase==='saving')guest=onboardingHelpers.prepareDraftSave(guest,before.user);
  const raw=JSON.stringify(guest);t.regionStorage.set(onboardingHelpers.DRAFT_STORAGE_KEY,raw);await t.windowEvents.storage({type:'storage',key:onboardingHelpers.DRAFT_STORAGE_KEY,newValue:raw});await settle();
  await t.windowEvents.pagehide({type:'pagehide',persisted:true});await t.windowEvents.pageshow({type:'pageshow',persisted:true});await settle();
  assert.equal(t.ctx.location.hash,'#editor/search/own-s1');assert.equal(t.document.getElementById('entity-form'),form,'Guest draft and lifecycle events retain the mounted owned editor');assert.equal(t.document.getElementById('f-title'),title);assert.equal(t.document.getElementById('f-description'),description);assert.equal(title.value,'A saját szerkesztés még nem mentett címe');assert.equal(description.value,'A saját szerkesztés nyers mezőértéke maradjon meg.');assert.equal(editorStep(t),3);assert.equal(t.document.getElementById('editor-step-button-3').getAttribute('aria-current'),'step');
  for(const [type,count]of Object.entries(listeners))assert.equal(t.document.listenerCount(type),count,'Page restoration retains the existing '+type+' listeners');assert.equal(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY),raw,'An owned editor never rewrites or consumes the unrelated guest draft');assert.equal(saves.length,0);assert.equal(t.connected.length,0);assert.equal(t.document.getElementById('hosted-auth-form'),null);assert.equal(t.document.getElementById('onboarding-save-panel'),null);assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.deepEqual(local.getState(),before);
 });
});

test('seller location-topic Next rejects an unknown street and normalizes a valid house before advancing',async()=>{
 const t=await setup();t.ui.openEditor('property');await chooseEditorType(t,'Lakás');await chooseLocation(t,'city:Debrecen');
 const street=t.document.getElementById('f-street'),house=t.document.getElementById('f-houseNumber');street.value='Nemlétező példa utca';house.value='1.c.';
 let checks=0;const validate=t.model.validatePropertyAddress;t.model.validatePropertyAddress=(...args)=>{checks++;return validate(...args);};
 await editorAction(t,'editor-next');assert.equal(editorStep(t),1);assert.match(t.document.getElementById('property-address-status').textContent,/katalógus/);assert.equal(checks,1);
 street.value=testStreetName(t);formInputEvent(t,street,'input');await editorAction(t,'editor-next-top');assert.equal(editorStep(t),2);assert.equal(house.value,'1/C');assert.equal(t.document.getElementById('property-address-status').hidden,true);assert.equal(checks,2);
 await editorAction(t,'editor-back');await editorAction(t,'editor-next');assert.equal(editorStep(t),2);assert.equal(checks,2,'Back/Next reuses the unchanged local catalogue validation, without another request');
});
test('an old location-topic address response cannot replace newer edits or advance a retired editor',async()=>{
 const t=await setup();t.ui.openEditor('property');await chooseEditorType(t,'Lakás');await chooseLocation(t,'city:Debrecen');const street=t.document.getElementById('f-street'),house=t.document.getElementById('f-houseNumber');street.value=testStreetName(t);house.value='1.c.';
 let finish,request;const validate=t.model.validatePropertyAddress;t.model.validatePropertyAddress=async(input,{signal})=>{request={input,signal};return await new Promise(resolve=>{finish=resolve;});};
 const pending=editorAction(t,'editor-next');await settle();assert.equal(editorStep(t),1);assert.equal(t.document.getElementById('entity-form').getAttribute('aria-busy'),'true');
 house.value='2.b.';formInputEvent(t,house,'input');assert.equal(request.signal.aborted,true);finish(await validate(request.input));await pending;assert.equal(editorStep(t),1);assert.equal(house.value,'2.b.');assert.equal(t.document.getElementById('entity-form').getAttribute('aria-busy'),null);
 t.model.validatePropertyAddress=validate;await editorAction(t,'editor-next');assert.equal(editorStep(t),2);assert.equal(house.value,'2/B');
});
test('an existing property early Save cannot bypass the first-topic catalogue check',async()=>{
 const raw=configuredCriteriaRaw('property'),owned=raw.properties.find(item=>item.id==='own-p1');owned.locationId='city:Debrecen';owned.city='Debrecen';owned.district='';owned.street=testStreetName();owned.houseNumber='1';owned.streetId=null;owned.addressDetails={street:owned.street,houseNumber:'1',postalCode:''};
 const t=await setup({initialRaw:raw});let writes=0;t.model.saveEntity=()=>{writes++;throw new Error('Must not save');};t.ui.openEditor('property','own-p1');
 const street=t.document.getElementById('f-street');street.value='Nemlétező példa utca';formInputEvent(t,street,'input');
 const form=t.document.getElementById('entity-form');await form.handlers.submit({preventDefault(){}});assert.equal(writes,0);assert.equal(editorStep(t),1);assert.match(t.document.getElementById('property-address-status').textContent,/katalógus/);
});


test('outgoing status groups show seen/rejected dates and keep each sending label in its footer',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState(),candidate=local.feed()[0],at=new Date(Date.now()-3*86400000).toISOString();
 const items=[{...candidate,id:'waiting',title:'Visszajelzésre vár',sentAt:at,likedAt:at,recipientSeenAt:at,status:'pending',myDecision:'liked'},{...candidate,id:'rejected',title:'Elutasított otthon',sentAt:at,likedAt:at,recipientSeenAt:at,rejectedAt:at,replyDecision:'passed',status:'rejected',myDecision:'liked'},{...candidate,id:'expired',title:'Lejárt otthon',sentAt:at,likedAt:at,expiresAt:at,status:'expired',isExpired:true,myDecision:'liked'}];
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>baseline,outgoingRequests:async()=>({active:baseline.active,items,total:3,hasMore:false,sort:'status'})}});await t.click({page:'outgoing'});
 const html=t.document.getElementById('app').innerHTML;assert.match(html,/Akiknek kapcsolatfelvételi kérelmet küldtél\./);assert.match(html,/Látta 3 napja/);assert.match(html,/Elutasítva <time/);assert.match(html,/Elutasított kérelmek/);assert.match(html,/Lejárt kérelmek/);assert.ok(html.includes('Lejárt: <time datetime="'+at+'">'),'Expired requests show the actual expiration date in their corner label');assert.equal((html.match(/class="outgoing-sent-footer"/g)||[]).length,3);assert.equal((html.match(/Látta /g)||[]).length,1,'A rejected request replaces the seen label');assert.ok(html.indexOf('data-id="waiting"')<html.indexOf('data-id="rejected"'));assert.ok(html.indexOf('data-id="rejected"')<html.indexOf('data-id="expired"'));
});

test('outgoing seen labels use today at zero days and omit invalid timestamps without changing rejected status',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState(),candidate=local.feed()[0],now=Date.now(),sentAt=new Date(now-3*86400000).toISOString();
 const rows=[['today',now-1000],['under-day',now-23*3600000],['older',now-2.25*86400000],['future',now+60000],['invalid','not-a-date'],['rejected',now-1000]];
 const items=rows.map(([id,value])=>({...candidate,id,title:id,sentAt,likedAt:sentAt,recipientSeenAt:typeof value==='number'?new Date(value).toISOString():value,status:id==='rejected'?'rejected':'pending',myDecision:'liked',...(id==='rejected'?{rejectedAt:sentAt,replyDecision:'passed'}:{})}));
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>baseline,outgoingRequests:async()=>({active:baseline.active,items,total:items.length,hasMore:false,sort:'status'})}});await t.click({page:'outgoing'});
 const html=t.document.getElementById('app').innerHTML,card=id=>html.match(new RegExp('<article\\b[^>]*data-id="'+id+'"[^>]*>[\\s\\S]*?<\\/article>'))?.[0]||'';
 for(const id of ['today','under-day','future']){assert.ok(card(id));assert.match(card(id),/outgoing-response-label is-seen/);assert.match(card(id),/Ma látta<\/span>/);}
 assert.match(card('older'),/Látta 2 napja/);assert.doesNotMatch(card('invalid'),/outgoing-response-label is-seen|NaN|Invalid Date/);assert.match(card('rejected'),/outgoing-response-label is-rejected/);assert.doesNotMatch(card('rejected'),/Ma látta|outgoing-response-label is-seen/);assert.doesNotMatch(html,/Látta 0 napja|Látta -\d+ napja/);
});

test('outgoing sort changes issue only one bounded outgoing read and date grouping has no empty months',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState(),candidate=local.feed()[0],reads=[],stateReads=[];
 const items=[{...candidate,id:'newer',title:'Újabb kérés',sentAt:'2026-12-19T10:00:00Z',status:'pending'},{...candidate,id:'older',title:'Régebbi kérés',sentAt:'2026-10-19T10:00:00Z',status:'expired',isExpired:true}];
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async options=>{stateReads.push(options);return baseline;},outgoingRequests:async options=>{reads.push(options);return{active:baseline.active,items,total:2,hasMore:false,sort:options.sort};}}});await t.click({page:'outgoing'});const count=stateReads.length,select=t.document.getElementById('outgoing-sort');select.value='date';await select.handlers.change({currentTarget:select});await settle();
 assert.equal(stateReads.length,count,'Changing order must not reload owned profiles, matches or account data');assert.deepEqual(reads.map(row=>row.sort),['status','date']);assert.equal(reads[1].limit,50);assert.equal('cursor'in reads[1],false);const html=t.document.getElementById('app').innerHTML;assert.match(html,/2026\. december/);assert.match(html,/2026\. október/);assert.doesNotMatch(html,/2026\. november/);assert.equal((html.match(/outgoing-month-section/g)||[]).length,2);
 const same=t.document.getElementById('outgoing-sort');await same.handlers.change({currentTarget:same});assert.equal(reads.length,2,'Selecting the current order does nothing');
});

test('outgoing sort retires late reads after navigation',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState(),candidate=local.feed()[0];let release,signal,sortReads=0;
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>baseline,outgoingRequests:async options=>{if(options.sort==='date'&&++sortReads===1){signal=options.signal;return await new Promise(resolve=>{release=()=>resolve({active:baseline.active,items:[{...candidate,title:'Elavult kérelem',sentAt:'2026-12-19T10:00:00Z'}],total:1,hasMore:false,sort:'date'});});}return{active:baseline.active,items:[],total:0,hasMore:false,sort:options.sort};}}});await t.click({page:'outgoing'});let select=t.document.getElementById('outgoing-sort');select.value='date';const sorting=select.handlers.change({currentTarget:select});await settle();await t.click({page:'settings'});assert.equal(signal.aborted,true);release();await sorting;assert.equal(t.ctx.location.hash,'#settings');assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Elavult kérelem/);
});


test('closing a read-only modal recovers a cancelled outgoing sort instead of leaving a permanent loading state',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState(),candidate=local.feed()[0];let release,signal,dateReads=0;
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>baseline,outgoingRequests:async options=>{if(options.sort==='date'&&++dateReads===1){signal=options.signal;return await new Promise(resolve=>{release=()=>resolve({active:baseline.active,items:[{...candidate,title:'Elavult kérelem',sentAt:'2026-12-19T10:00:00Z'}],total:1,hasMore:false,sort:'date'});});}return{active:baseline.active,items:[{...candidate,title:'Friss kérelem',sentAt:'2026-12-19T10:00:00Z'}],total:1,hasMore:false,sort:options.sort};}}});await t.click({page:'outgoing'});const select=t.document.getElementById('outgoing-sort');select.value='date';const sorting=select.handlers.change({currentTarget:select});await settle();t.ui.openModal('<h2>Csak megnézem</h2>');assert.equal(signal.aborted,true);release();await sorting;assert.match(t.document.getElementById('modal-root').innerHTML,/Csak megnézem/);t.ui.closeModal();await settle();assert.ok(dateReads>=2);const html=t.document.getElementById('app').innerHTML;assert.doesNotMatch(html,/Kérelmek rendezése/);assert.match(html,/Friss kérelem/);assert.doesNotMatch(html,/Elavult kérelem/);
});

test('outgoing date continuation appends into existing months without duplicate or empty sections',async()=>{
 const local=createModel({getItem:()=>null,setItem:()=>{}}),baseline=local.getState(),candidate=local.feed()[0],reads=[];
 const make=(id,sentAt)=>({...candidate,id,outgoingDecisionId:'sent-'+id,title:id,sentAt,status:'pending'});
 const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>baseline,outgoingRequests:async options=>{reads.push(options);return options.sort==='date'?{active:baseline.active,items:options.cursor?[make('dec-second','2026-12-18T10:00:00Z'),make('oct-first','2026-10-19T10:00:00Z')]:[make('dec-first','2026-12-19T10:00:00Z')],total:3,limit:1,hasMore:!options.cursor,nextCursor:options.cursor?null:'next-date',sort:'date'}:{active:baseline.active,items:[],total:0,hasMore:false,sort:'status'};}}});await t.click({page:'outgoing'});const select=t.document.getElementById('outgoing-sort');select.value='date';await select.handlers.change({currentTarget:select});await t.click({action:'activity-page-retry',activityPage:'outgoing'});await settle();assert.equal(reads.at(-1).sort,'date');assert.equal(reads.at(-1).cursor,'next-date');const html=t.document.getElementById('app').innerHTML;assert.equal((html.match(/outgoing-month-section/g)||[]).length,2);assert.equal((html.match(/id="outgoing-section-2026-12"/g)||[]).length,1);assert.equal((html.match(/class="[^"]*outgoing-card/g)||[]).length,3);assert.ok(html.indexOf('data-id="dec-first"')<html.indexOf('data-id="dec-second"'));assert.ok(html.indexOf('data-id="dec-second"')<html.indexOf('data-id="oct-first"'));
});

test('confirmed credit changes survive header remounts while initial and same-balance profile reads stay silent',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}});let snapshot=local.getState(),reads=0;
 const t=await setup({hosted:true,authenticated:true,captureTimers:true,apiOverrides:{getState:()=>{reads++;return structuredClone(snapshot);}}});
 assert.equal(t.document.getElementById('workspace-credit-feedback'),null,'The initial account balance is not a transaction');
 const before=t.ui.getModelState().credits,scope=t.ui.captureDecisionScope(t.ui.getRecommendations()[0]),beforeReads=reads;snapshot.credits=before-2;
 assert.equal(t.ui.applyFinancialReceipt({credits:snapshot.credits},scope),true);assert.equal(reads,beforeReads,'Animating a confirmed debit never fetches the account');
 const control=t.document.getElementById('workspace-credit-balance'),first=t.document.getElementById('workspace-credit-feedback'),sequence=first.dataset.creditChange;
 assert.equal(first.dataset.delta,'-2');assert.equal(first.dataset.before,String(before));assert.equal(first.dataset.after,String(snapshot.credits));assert.equal(first.bodyChild,true,'The receipt belongs to the viewport, outside the rendered app and its header');assert.match(first.innerHTML,/2 kredit levonva/);assert.equal(control.classList.contains('has-credit-change'),false,'The balance control no longer pulses');assert.equal(t.document.getElementById('workspace-credit-amount').textContent,String(snapshot.credits));
 await t.ui.render();const replacement=t.document.getElementById('workspace-credit-balance');assert.notEqual(replacement,control,'Discovery can replace its whole header after the decision');assert.equal(t.document.getElementById('workspace-credit-feedback'),first,'The same independent receipt survives, without recreating or restarting it');assert.equal(first.dataset.creditChange,sequence);assert.equal(first.dataset.before,String(before));assert.equal(first.dataset.after,String(snapshot.credits));
 t.timers.findLast(timer=>timer.delay===2800).callback();assert.equal(t.document.getElementById('workspace-credit-feedback'),null);
 snapshot.active={kind:'search',id:snapshot.searches.find(row=>row.id!==snapshot.active.id).id};await t.ui.render();assert.equal(t.document.getElementById('workspace-credit-feedback'),null,'Selecting a different profile does not invent an account-wide charge');
 snapshot.credits-=1;snapshot.active={kind:'property',id:snapshot.properties[0].id};await t.ui.render();assert.equal(t.document.getElementById('workspace-credit-feedback').dataset.delta,'-1','A real delta still appears when a different profile becomes active in the same response');
});

test('photo renewal acknowledges its balance immediately without redrawing the draft or repeating feedback on Finance',async()=>{
 const snapshot=createModel({getItem:()=>null,setItem(){}}).getState(),property=snapshot.properties[0],slot={id:'renewed-paid-photo',url:property.images[0],expiresAt:new Date(Date.now()+180*86400000).toISOString(),expired:false,isFree:false};let reads=0,renewals=0;
 const t=await setup({hosted:true,authenticated:true,captureTimers:true,apiOverrides:{getState:()=>{reads++;return structuredClone(snapshot);},renewPropertyPhotoSlot:async id=>{assert.equal(id,property.id);if(!renewals++)snapshot.credits--;return{property:{...structuredClone(property),photoSlots:[slot]},slot,credits:snapshot.credits,charged:1};}}});
 await t.ui.openEditor('property',property.id);await settle();const form=t.document.getElementById('entity-form'),title=t.document.getElementById('f-title'),before=t.ui.getModelState().credits,beforeReads=reads,storedDraft=t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY),renew=t.photoEditors.at(-1).options.onRenew;title.value='Még nem mentett szerkesztett cím';title.focus();
 const options={requestId:'70000000-0000-4000-8000-000000000001'};await renew(slot.id,options);const feedback=t.document.getElementById('workspace-credit-feedback'),timer=t.timers.findLast(timer=>timer.delay===2800);
 assert.equal(t.ui.getModelState().credits,before-1);assert.equal(t.ui.getModelState().ledgerLoaded,false);assert.equal(t.document.getElementById('workspace-credit-amount').textContent,String(before-1));assert.ok(feedback);assert.equal(feedback.dataset.delta,'-1');assert.equal(feedback.dataset.before,String(before));assert.equal(feedback.dataset.after,String(before-1));assert.equal(reads,beforeReads,'The authoritative renewal response needs no balance read');assert.equal(t.document.getElementById('entity-form'),form);assert.equal(title.value,'Még nem mentett szerkesztett cím');assert.equal(t.document.activeElement,title);assert.equal(t.regionStorage.get(onboardingHelpers.DRAFT_STORAGE_KEY),storedDraft);
 await renew(slot.id,options);assert.equal(t.document.getElementById('workspace-credit-feedback'),feedback,'A replayed receipt reports its balance, not another charged debit');assert.equal(t.timers.findLast(timer=>timer.delay===2800),timer);
 timer.callback();assert.equal(t.document.getElementById('workspace-credit-feedback'),null);await t.ui.changePage('credits');await settle();assert.equal(t.ui.getModelState().credits,before-1);assert.equal(t.document.getElementById('workspace-credit-feedback'),null,'The Finance refresh cannot animate the already acknowledged debit again');
});

test('late photo renewal updates the same-account wallet after navigation but skips a replaced account',async context=>{
 for(const fence of ['route','account','session'])await context.test(fence,async()=>{
  const snapshot=createModel({getItem:()=>null,setItem(){}}).getState(),property=snapshot.properties[0];let release,newerForm,newerName;
  const t=await setup({hosted:true,authenticated:true,captureTimers:true,regionStorage:{'otthonra.api':'renewal-session-a'},apiOverrides:{getState:()=>structuredClone(snapshot),getProfileSummary:()=>structuredClone(snapshot),renewPropertyPhotoSlot:()=>new Promise(resolve=>{release=resolve;})}});
  await t.ui.openEditor('property',property.id);await settle();const before=t.ui.getModelState().credits,pending=t.photoEditors.at(-1).options.onRenew('renewed-paid-photo',{requestId:'70000000-0000-4000-8000-000000000002'}),rejected=assert.rejects(pending,/A munkamenet megváltozott/);await settle();
  if(fence==='route'){await t.ui.changePage('settings');newerForm=t.document.getElementById('profile-form');newerName=t.document.getElementById('f-name');newerName.value='Új oldal mentetlen neve';newerForm.dataset.unsaved='true';newerName.focus();}else if(fence==='account')await t.click({action:'disconnect'});else{t.regionStorage.set('otthonra.api','renewal-session-b');await t.windowEvents.storage({key:'otthonra.api'});await settle();}snapshot.credits=before-1;release({property:{...property,title:'Régi szerkesztő késői válasza'},credits:before-1,charged:1});await rejected;await settle();
  if(fence==='route'){assert.equal(t.ctx.location.hash,'#settings');assert.equal(t.ui.getModelState().credits,before-1);assert.equal(t.document.getElementById('workspace-credit-feedback').dataset.delta,'-1');assert.equal(t.ui.getModelState().properties.find(row=>row.id===property.id).title,property.title,'A closed editor cannot apply stale property data');assert.equal(t.document.getElementById('profile-form'),newerForm);assert.equal(newerName.value,'Új oldal mentetlen neve');assert.equal(t.document.activeElement,newerName);}
  else if(fence==='session'){assert.equal(t.ui.getModelState().credits,before);assert.equal(t.document.getElementById('workspace-credit-feedback'),null);}
  else{assert.equal(t.ui.getModelState(),null);assert.equal(t.document.getElementById('workspace-credit-feedback'),null);assert.equal(t.document.getElementById('workspace-credit-balance'),null);}
 });
});

test('a late photo renewal restarts the pending Finance read and keeps its acknowledged balance and ledger',async()=>{
 const snapshot=createModel({getItem:()=>null,setItem(){}}).getState(),property=snapshot.properties[0];let releaseRenewal,releaseOldFinance,oldSignal,financeReads=0;
 const t=await setup({hosted:true,authenticated:true,captureTimers:true,apiOverrides:{getState:async(options={})=>{
  if(options.includeLedger===true&&++financeReads===1){const stale={...structuredClone(snapshot),ledgerLoaded:true};oldSignal=options.signal;return await new Promise(resolve=>{releaseOldFinance=()=>resolve(stale);});}
  return {...structuredClone(snapshot),ledger:options.includeLedger===true?structuredClone(snapshot.ledger):[],ledgerLoaded:options.includeLedger===true};
 },renewPropertyPhotoSlot:()=>new Promise(resolve=>{releaseRenewal=resolve;})}});
 await t.ui.openEditor('property',property.id);await settle();const before=t.ui.getModelState().credits,pending=t.photoEditors.at(-1).options.onRenew('renewed-paid-photo',{requestId:'70000000-0000-4000-8000-000000000003'}),rejected=assert.rejects(pending,/A munkamenet megváltozott/);await settle();const opening=t.ui.changePage('credits');await settle();assert.equal(financeReads,1);assert.ok(releaseOldFinance);
 snapshot.credits=before-1;snapshot.ledger=[{id:'photo-renewal-credit',amount:-1,description:'Fizetett fénykép megújítása',createdAt:new Date().toISOString()}];releaseRenewal({property,credits:snapshot.credits,charged:1});await rejected;await settle();
 assert.equal(oldSignal.aborted,true);assert.equal(financeReads,2,'The retired current-page read must be restarted');assert.equal(t.ui.getModelState().credits,before-1);assert.equal(t.ui.getModelState().ledgerLoaded,true);assert.equal(t.ui.getModelState().ledger[0].id,'photo-renewal-credit');assert.match(t.document.getElementById('app').innerHTML,/Fizetett fénykép megújítása/);const feedback=t.document.getElementById('workspace-credit-feedback');assert.ok(feedback);assert.equal(feedback.dataset.delta,'-1');
 releaseOldFinance();await opening;await settle();assert.equal(t.ui.getModelState().credits,before-1);assert.equal(t.ui.getModelState().ledger[0].id,'photo-renewal-credit');assert.equal(t.document.getElementById('workspace-credit-feedback'),feedback,'The late cancelled read cannot roll back or repeat the debit');
});

test('credit grants show their signed amount and logout retires both the feedback and late receipt',async()=>{
 const t=await setup({hosted:true,authenticated:true,captureTimers:true}),scope=t.ui.captureDecisionScope(t.ui.getRecommendations()[0]),before=t.ui.getModelState().credits;
 await t.click({action:'confirm-test-credits',amount:'20'});assert.equal(t.ui.getModelState().credits,before+20);assert.equal(t.document.getElementById('workspace-credit-feedback').dataset.delta,'20');assert.equal(t.document.getElementById('workspace-credit-feedback').dataset.before,String(before));assert.equal(t.document.getElementById('workspace-credit-feedback').dataset.after,String(before+20));assert.ok(t.document.getElementById('workspace-credit-feedback').classList.contains('is-credit-addition'));
 await t.click({action:'disconnect'});assert.equal(t.document.getElementById('workspace-credit-feedback'),null);assert.equal(t.document.getElementById('workspace-credit-balance'),null);assert.equal(t.ui.applyFinancialReceipt({credits:before-2},scope),false,'A receipt from the signed-out account cannot animate the public header');t.runTimers();assert.equal(t.document.getElementById('workspace-credit-feedback'),null);
});

test('credit receipts need no header and duplicate or retired timers cannot restart or erase the latest debit',async()=>{
 let reads=0;const snapshot=createModel({getItem:()=>null,setItem(){}}).getState(),t=await setup({hosted:true,authenticated:true,captureTimers:true,apiOverrides:{getState:()=>{reads++;return structuredClone(snapshot);}}}),scope=t.ui.captureDecisionScope(t.ui.getRecommendations()[0]),before=t.ui.getModelState().credits;
 t.document.getElementById('workspace-credit-balance').remove();const focus=t.document.activeElement,beforeReads=reads;
 assert.equal(t.ui.applyFinancialReceipt({credits:before-2},scope),true);const first=t.document.getElementById('workspace-credit-feedback'),firstTimer=t.timers.findLast(timer=>timer.delay===2800);assert.ok(first);assert.equal(first.bodyChild,true);assert.equal(first.dataset.before,String(before));assert.equal(first.dataset.after,String(before-2));
 assert.equal(t.ui.applyFinancialReceipt({credits:before-2},scope),true);assert.equal(t.document.getElementById('workspace-credit-feedback'),first,'A replayed acknowledged balance does not restart the receipt');assert.equal(t.timers.findLast(timer=>timer.delay===2800),firstTimer);
 const nextScope=t.ui.captureDecisionScope(t.ui.getRecommendations()[0]);assert.equal(t.ui.applyFinancialReceipt({credits:before-3},nextScope),true);const latest=t.document.getElementById('workspace-credit-feedback');assert.notEqual(latest,first);assert.equal(latest.dataset.before,String(before-2));assert.equal(latest.dataset.after,String(before-3));firstTimer.callback();assert.equal(t.document.getElementById('workspace-credit-feedback'),latest,'An older timer cannot dismiss the newer receipt');assert.equal(t.document.activeElement,focus,'A receipt never moves focus');assert.equal(reads,beforeReads,'Receipt presentation performs no account read');t.timers.findLast(timer=>timer.delay===2800).callback();assert.equal(t.document.getElementById('workspace-credit-feedback'),null);
});

test('returning to a public page after a paid action keeps the confirmed balance above an older landing snapshot',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}});let snapshot=local.getState(),hold=false,release;
 const t=await setup({hosted:true,authenticated:true,hash:'#landing',captureTimers:true,apiOverrides:{getState:async()=>{if(hold)await new Promise(resolve=>{release=resolve;});return structuredClone(snapshot);}}});await settle();
 await t.click({page:'discover'});const before=t.ui.getModelState().credits,scope=t.ui.captureDecisionScope(t.ui.getRecommendations()[0]);snapshot.credits=before-2;assert.equal(t.ui.applyFinancialReceipt({credits:snapshot.credits},scope),true);
 hold=true;const returning=t.click({action:'landing'});await settle();assert.equal(t.document.getElementById('workspace-credit-balance').getAttribute('aria-label'),`${snapshot.credits} kredit – egyenleg`,'The old public snapshot cannot restore a pre-charge balance while its normal read is pending');assert.equal(t.document.getElementById('workspace-credit-feedback').dataset.delta,'-2');
 hold=false;release();await returning;await settle();assert.equal(t.document.getElementById('workspace-credit-feedback').dataset.delta,'-2','The normal landing refresh must not invent a compensating credit grant');
});

test('the active-property thumbnail uses the gallery main image and keeps icon fallbacks when no safe images remain',()=>{
 const start=source.indexOf('function workspaceProfilePhoto('),end=source.indexOf('function workspaceActiveProfileMarkup(',start);
 const context=vm.createContext({...propertyPhotoGallery,icon:name=>`<svg data-icon="${name}"></svg>`,esc:value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))});
 vm.runInContext(source.slice(start,end)+';globalThis.profileIcon=workspaceProfileIconMarkup;',context);
 const first='https://images.example.test/property-photos/'+'a'.repeat(32)+'/gallery.webp',second=first.replace('a'.repeat(32),'b'.repeat(32));
 assert.match(context.profileIcon({images:[first,second]},'property'),/src="https:\/\/images\.example\.test\/property-photos\/a{32}\/thumb\.webp"/);
 assert.match(context.profileIcon({images:[second,first]},'property'),/src="https:\/\/images\.example\.test\/property-photos\/b{32}\/thumb\.webp"/,'Reordering changes the main thumbnail without preferring a particular upload');
 assert.match(context.profileIcon({images:['/assets/living.jpg',first]},'property'),/src="\/assets\/living\.jpg"/,'The browser-demo main photo uses the same slot as an uploaded photo');
 assert.match(context.profileIcon({images:['https://images.unsplash.com/photo-example?auto=format&fit=crop',first]},'property'),/src="https:\/\/images\.unsplash\.com\/photo-example\?auto=format&amp;fit=crop"/,'The hosted test-catalogue main photo remains safe and ordered');
 assert.equal(context.profileIcon({images:[]},'property'),'<svg data-icon="home"></svg>');
 for(const invalid of ['javascript:alert(1)','http://example.test/image.jpg','https://user:password@example.test/image.jpg','/assets/../private.jpg',' https://example.test/image.jpg','data:image/png;base64,invalid']){
  assert.equal(context.profileIcon({images:[invalid]},'property'),'<svg data-icon="home"></svg>');
  assert.match(context.profileIcon({images:[invalid,first,second]},'property'),/src="https:\/\/images\.example\.test\/property-photos\/a{32}\/thumb\.webp"/,'Invalid legacy entries follow the gallery policy while valid photo order stays unchanged');
 }
 assert.equal(context.profileIcon({images:[first]},'search'),'<svg data-icon="search"></svg>');
 let failed;const failureContext=vm.createContext({document:{addEventListener:(type,handler,capture)=>{assert.equal(type,'error');assert.equal(capture,true);failed=handler;}}});
 vm.runInContext(source.split('\n').find(line=>line.startsWith("document.addEventListener('error',")),failureContext);
 const broken={hidden:false,matches:selector=>selector==='img[data-workspace-profile-photo]'};failed({target:broken});assert.equal(broken.hidden,true,'A broken thumbnail reveals the unchanged house icon');
 const unrelated={hidden:false,matches:()=>false};failed({target:unrelated});assert.equal(unrelated.hidden,false,'Other image errors remain independent');
});

test('seller map-only land workflow confirms one private point before validation and creation without postal data',async()=>{
 let geometryLoads=0;const t=await setup({mockMaps:true,geographyLoader:async()=>{geometryLoads++;return {geometries:new Map([['city:Debrecen',{}]]),distance:()=>0};}});
 const initialGeometryLoads=geometryLoads;t.ui.openEditor('property');assert.equal(editorStep(t),0);assert.equal(t.document.getElementById('property-map-address-mode').hidden,true);
 await chooseEditorType(t,'Telek');assert.equal(editorStep(t),1);
 await editorAction(t,'editor-next');const town=t.document.getElementById('location-input');assert.equal(town.validationMessage,'Add meg, melyik településen található az ingatlan.');assert.ok(town.reportedValidity>0);assert.equal(t.document.getElementById('location-error').hidden,true);
 await chooseLocation(t,'city:Debrecen');assert.equal(t.document.getElementById('property-map-address-mode').hidden,false);
 await editorAction(t,'property-no-address');await settle();assert.equal(t.pointPickers.length,1);const picker=t.pointPickers[0];assert.equal(picker.config.location.id,'city:Debrecen');assert.equal(picker.config.point,null);
 assert.equal(t.ctx.location.hash,'#property-location-map');assert.equal(t.document.getElementById('app').hidden,true);assert.equal(t.document.getElementById('modal-root').innerHTML,'');assert.doesNotMatch(t.document.getElementById('property-point-page').innerHTML,/<input\b|location-search/,'The exact-point map has no search field');
 const confirm=t.document.getElementById('property-point-confirm');assert.equal(confirm.disabled,true);picker.select({latitude:47.53,longitude:21.63});assert.equal(confirm.disabled,false);assert.equal(t.document.getElementById('f-noPostalAddress').value,'false');assert.equal(t.document.getElementById('f-mapLatitude').value,'','Preview coordinates are not committed before explicit confirmation');
 await editorAction(t,'property-point-confirm');await settle();assert.equal(picker.disposed,true);assert.equal(t.document.getElementById('property-point-page'),null);assert.equal(t.ctx.location.hash,'#onboarding');assert.equal(t.document.getElementById('app').hidden,false);assert.equal(t.document.getElementById('f-noPostalAddress').value,'true');assert.equal(t.document.getElementById('f-mapLatitude').value,'47.53');assert.equal(t.document.getElementById('f-mapLongitude').value,'21.63');
 for(const name of ['street','houseNumber']){const field=t.document.getElementById('f-'+name);assert.equal(field.disabled,true);assert.equal(field.required,false);}
 let draft=storedOnboarding(t);assert.equal(draft.data.noPostalAddress,true);assert.equal(Number(draft.data.mapLatitude),47.53);assert.equal(Number(draft.data.mapLongitude),21.63);
 await editorAction(t,'editor-next');assert.equal(editorStep(t),2);assert.equal(geometryLoads,initialGeometryLoads+1);
 setEditorValues(t,{price:'25',area:'800',title:'Külterületi telek a város szélén'});await advanceEditor(t,5);submitEditor(t);await settle();
 const saved=t.model.getState().properties.find(property=>property.title==='Külterületi telek a város szélén');assert.ok(saved);assert.equal(saved.address,'');assert.equal(saved.addressDetails.noPostalAddress,true);assert.equal(saved.addressDetails.latitude,47.53);assert.equal(saved.addressDetails.longitude,21.63);assert.equal(geometryLoads,initialGeometryLoads+1);assert.equal(storedOnboarding(t),null);
});

test('map page cancellation preserves the postal form and reverting a confirmed point restores required address inputs',async()=>{
 const t=await setup({mockMaps:true});t.ui.openEditor('property');await chooseEditorType(t,'Telek');await chooseLocation(t,'city:Debrecen');
 await editorAction(t,'property-no-address');await settle();const first=t.pointPickers[0],form=t.document.getElementById('entity-form');first.select({latitude:47.52,longitude:21.62});await editorAction(t,'property-point-cancel');await settle();assert.equal(first.disposed,true);assert.equal(t.document.getElementById('entity-form'),form);assert.equal(t.document.getElementById('f-noPostalAddress').value,'false');assert.equal(t.document.getElementById('f-mapLatitude').value,'');first.config.onChange({latitude:47.54,longitude:21.64});assert.equal(t.document.getElementById('f-mapLatitude').value,'','A late cancelled callback cannot change the preserved form');await editorAction(t,'editor-next');assert.equal(editorStep(t),1);assert.equal(t.document.activeElement.id,'f-street');
 await editorAction(t,'property-no-address');await settle();const second=t.pointPickers[1];second.select({latitude:47.53,longitude:21.63});await editorAction(t,'property-point-confirm');await settle();
 await editorAction(t,'property-use-postal-address');assert.equal(t.document.getElementById('f-noPostalAddress').value,'false');assert.equal(t.document.getElementById('f-mapLatitude').value,'');assert.equal(t.document.getElementById('f-mapLongitude').value,'');assert.equal(t.document.getElementById('property-postal-address-fields').hidden,false);
 for(const name of ['street','houseNumber']){const field=t.document.getElementById('f-'+name);assert.equal(field.disabled,false);assert.equal(field.required,true);}
 await editorAction(t,'editor-next');assert.equal(editorStep(t),1);assert.equal(t.document.activeElement.id,'f-street');assert.ok(t.document.getElementById('f-street').reportedValidity>0);
 const draft=storedOnboarding(t);assert.equal(draft.data.noPostalAddress,false);assert.equal(Object.hasOwn(draft.data,'mapLatitude'),false);assert.equal(Object.hasOwn(draft.data,'mapLongitude'),false);
});

test('a replaced guest draft retires the routed map before a late pin callback can change the new editor',async()=>{
 const original=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('property',{title:'Régi szerkesztett telek',type:'Telek',locationId:'city:Debrecen'},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:false,completedSteps:[0]}}),{step:1});
 const t=await setup({hosted:true,hash:'#onboarding',mockMaps:true,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(original)}});await editorAction(t,'property-no-address');await settle();const picker=t.pointPickers[0];assert.ok(picker);
 const replacement=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('property',{title:'Másik lapon kezdett telek',type:'Telek',locationId:'city:Szeged'},{editor:{locations:[getLocation('city:Szeged')],titleGenerated:false,completedSteps:[0]}}),{step:1});onboardingHelpers.saveDraft(replacement,t.ctx.localStorage);await t.windowEvents.storage({key:onboardingHelpers.DRAFT_STORAGE_KEY});await settle();
 assert.equal(picker.disposed,true);assert.equal(t.document.getElementById('property-point-page'),null);assert.equal(t.ctx.location.hash,'#onboarding');assert.equal(t.document.getElementById('f-title').value,replacement.data.title);picker.config.onChange({latitude:47.53,longitude:21.63});assert.equal(storedOnboarding(t).id,replacement.id);assert.equal(storedOnboarding(t).data.noPostalAddress,false);assert.equal(t.document.getElementById('app').hidden,false);
});

test('an anonymous point page follows the explicit guest-editor login adoption without accepting another owner session',async()=>{
 const original=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('property',{title:'Vendégként elkezdett telek',type:'Telek',locationId:'city:Debrecen'},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:false,completedSteps:[0]}}),{step:1});
 const t=await setup({hosted:true,hash:'#onboarding',mockMaps:true,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(original)}});await editorAction(t,'property-no-address');await settle();const picker=t.pointPickers[0],form=t.document.getElementById('entity-form');await t.ctx.connectApi('https://test.example','guest@example.test','Secret123');t.regionStorage.set('otthonra.api','guest-login-session');await t.windowEvents.storage({key:'otthonra.api'});await settle();
 assert.equal(t.document.getElementById('entity-form'),form);assert.equal(t.ctx.location.hash,'#property-location-map');picker.select({latitude:47.53,longitude:21.63});await editorAction(t,'property-point-confirm');await settle();assert.equal(t.document.getElementById('f-mapLatitude').value,'47.53');
 await editorAction(t,'property-map-point-open');await settle();const old=t.pointPickers.at(-1);t.regionStorage.set('otthonra.api','different-owner-session');await t.windowEvents.storage({key:'otthonra.api'});await settle();assert.equal(old.disposed,true);assert.equal(t.document.getElementById('property-point-page'),null);old.config.onChange({latitude:48,longitude:22});assert.notEqual(storedOnboarding(t)?.data.mapLatitude,48);
});

test('a guest map for an already-owned draft is retired on login before accepting any old coordinates',async()=>{
 let original=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('property',{title:'Másik fiókhoz tartozó telek',type:'Telek',locationId:'city:Debrecen'},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:false,completedSteps:[0]}}),{step:1});original=onboardingHelpers.bindDraft(original,{id:'different-draft-owner',email:'different@example.test'});
 const t=await setup({hosted:true,hash:'#onboarding',mockMaps:true,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(original)}});await editorAction(t,'property-no-address');await settle();const old=t.pointPickers[0];await t.ctx.connectApi('https://test.example','guest@example.test','Secret123');t.regionStorage.set('otthonra.api','different-login-session');await t.windowEvents.storage({key:'otthonra.api'});await settle();assert.equal(old.disposed,true);assert.equal(t.document.getElementById('property-point-page'),null);old.config.onChange({latitude:48,longitude:22});assert.equal(storedOnboarding(t).ownerId,'different-draft-owner');assert.notEqual(storedOnboarding(t).data.mapLatitude,48);
});

test('restoring a version-two mapped seller draft preserves its validated location completion and raw point',async()=>{
 const draft=onboardingHelpers.updateDraft(onboardingHelpers.createDraft('property',{title:'Régi térképes telkem',type:'Telek',locationId:'city:Debrecen',price:'25',area:'800',noPostalAddress:true,mapLatitude:'47.53',mapLongitude:'21.63'},{editor:{locations:[getLocation('city:Debrecen')],titleGenerated:false,completedSteps:[0,1,2]}}),{step:3});draft.editor.layoutVersion=2;
 const t=await setup({hosted:true,hash:'#onboarding',mockMaps:true,regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)}});
 assert.equal(editorStep(t),3);assert.deepEqual(storedOnboarding(t).editor.completedSteps,[0,1,2]);assert.equal(storedOnboarding(t).editor.layoutVersion,onboardingHelpers.DRAFT_EDITOR_LAYOUT_VERSION);assert.equal(storedOnboarding(t).creationRequestId,draft.creationRequestId);
 assert.equal(t.document.getElementById('f-mapLatitude').value,'47.53');assert.equal(t.document.getElementById('f-mapLongitude').value,'21.63');assert.equal(t.document.getElementById('f-noPostalAddress').value,'true');assert.equal(t.document.getElementById('property-postal-address-fields').hidden,true);
 await editorAction(t,'editor-step-button-0');selectEditorType(t,'Ház');assert.equal(t.document.getElementById('f-noPostalAddress').value,'false');assert.equal(t.document.getElementById('f-mapLatitude').value,'');assert.equal(t.document.getElementById('f-mapLongitude').value,'');assert.equal(t.document.getElementById('property-map-address-mode').hidden,true);assert.equal(storedOnboarding(t).editor.completedSteps.includes(1),false,'A real type change invalidates the previous mapped location');
});

test('commercial seller wizard keeps optional subtype and floors while hiding room inputs through the real save flow',async()=>{
 const t=await setup();t.ui.openEditor('property');selectEditorType(t,'Üzlethelyiség');
 const group=t.document.getElementById('commercialType-group');assert.ok(group);assert.equal(group.offsetParent!==null,true);assert.equal(t.document.getElementById('f-commercialType').value,'');
 chooseOptionalCard(t,'commercialType','Utcai bejáratos');assert.equal(t.document.getElementById('f-commercialType').value,'Utcai bejáratos');chooseOptionalCard(t,'commercialType',null);assert.equal(t.document.getElementById('f-commercialType').value,'');chooseOptionalCard(t,'commercialType','Udvarban található');
 await editorAction(t,'editor-next');await chooseLocation(t,'city:Debrecen');setEditorValues(t,{street:testStreetName(t),houseNumber:'12',price:'35',area:'55',title:'Kis üzlet a belvárosban'});await advanceEditor(t,2);
 for(const field of ['wholeRooms','halfRooms'])assert.equal(t.document.getElementById('f-'+field).disabled,true);
 await advanceEditor(t,3);chooseOptionalCard(t,'condition','Jó');for(const field of ['floor','buildingFloors']){chooseOptionalCard(t,field,null);assert.equal(t.document.getElementById('required-f-'+field).hidden,true);assert.equal(t.document.getElementById('f-'+field).disabled,false);}
 await advanceEditor(t,5);submitEditor(t);await settle();const saved=t.model.getState().properties.find(item=>item.title==='Kis üzlet a belvárosban');assert.ok(saved);assert.equal(saved.commercialType,'Udvarban található');assert.deepEqual([saved.rooms,saved.wholeRooms,saved.halfRooms,saved.floor,saved.buildingFloors],[0,null,null,null,null]);
 t.ui.openEditor('property',saved.id);assert.equal(t.document.getElementById('f-commercialType').value,saved.commercialType);assert.equal(t.document.getElementById('entity-form').dataset.editing,'true');assert.equal(t.document.html.includes('Ingyenes hirdetés</span>'),false,'Existing profile editing has no free-new-ad ribbon');
});

test('commercial buyer wizard persists multiple optional subtype choices and clears them after changing back to residential',async()=>{
 const t=await setup();t.ui.openEditor('search');await chooseLocation(t,'city:Debrecen');await editorAction(t,'editor-next');selectEditorType(t,'Üzlethelyiség');
 for(const value of ['Utcai bejáratos','Egyéb'])changeChoice(t,editorChoice(t,'commercialTypes',value),true);await editorAction(t,'editor-next');
 for(const field of ['minRooms','maxRooms'])assert.equal(t.document.getElementById('f-'+field).disabled,true);setEditorValues(t,{maxPrice:'40',minArea:'30',title:'Üzlethelyiséget keresek'});await advanceEditor(t,5);submitEditor(t);await settle();const saved=t.model.getState().searches.find(item=>item.title==='Üzlethelyiséget keresek');assert.ok(saved);assert.deepEqual(saved.commercialTypes,['Utcai bejáratos','Egyéb']);assert.equal(saved.minRooms,null);assert.equal(saved.maxRooms,null);
 t.ui.openEditor('search',saved.id);await editorAction(t,'editor-step-button-1');selectEditorType(t,'Lakás');assert.equal(t.document.getElementById('commercialTypes-group').offsetParent,null);for(const field of ['minRooms','maxRooms'])assert.equal(t.document.getElementById('f-'+field).disabled,false);await advanceEditor(t,5);submitEditor(t);await settle();assert.deepEqual(t.model.getState().searches.find(item=>item.id===saved.id).commercialTypes,[]);
});

test('five-second discovery confirmations permit rapid likes and stale timers cannot retire the latest receipt',async()=>{
 const t=await bufferedDiscoveryFixture({captureTimers:true}),initial={...t.calls};
 for(let index=0;index<39;index++)await t.click({action:'pass'});
 const hold=t.hold(),beforeTimers=t.timers.length;
 t.ui.getRecommendations()[0].ownerFirstName='Eszter';await t.click({action:'like'});await settle();
 const first=t.document.getElementById('discovery-interest-feedback'),oldTimer=t.timers.slice(beforeTimers).find(timer=>timer.delay===5000);
 assert.ok(first);assert.ok(oldTimer);assert.ok(hold.started);
 const firstId=t.ui.getRecommendations()[0].id;
 t.ui.getRecommendations()[0].ownerFirstName='Áron';const nextTimers=t.timers.length;await t.click({action:'like'});await settle();
 const latest=t.document.getElementById('discovery-interest-feedback'),latestTimer=t.timers.slice(nextTimers).find(timer=>timer.delay===5000);
 assert.ok(latest);assert.notEqual(latest,first);assert.match(latest.innerHTML,/<strong>Áron<\/strong>/);assert.ok(latestTimer);
 assert.notEqual(t.ui.getRecommendations()[0].id,firstId);assert.equal(t.calls.writes,41);
 assert.equal(t.calls.feed,initial.feed+1);assert.equal(t.calls.state,initial.state);assert.equal(t.calls.pending,initial.pending);assert.equal(t.ui.getModelState().credits,91);
 oldTimer.callback();assert.equal(t.document.getElementById('discovery-interest-feedback'),latest);
 latestTimer.callback();assert.equal(t.document.getElementById('discovery-interest-feedback'),null);
 hold.release();await settle();assert.ok(t.ui.getRecommendations().every(item=>item.id!==firstId));assert.equal(t.calls.writes,41);assert.equal(t.calls.feed,initial.feed+1);
});
test('swiping is fenced to the captured recommendation and canceled gestures cannot decide',async()=>{
 const t=await bufferedDiscoveryFixture(),card=t.document.getElementById('candidate'),target={closest:selector=>selector==='#candidate'?card:null};
 const start=()=>t.document.handlers.pointerdown({target,clientX:100,clientY:200,pointerId:4,isPrimary:true,button:0});
 start();t.document.handlers.pointermove({clientX:180,clientY:200,pointerId:4});
 t.document.handlers.lostpointercapture({pointerId:4,target});assert.notEqual(card.style.transform,'','Transferring implicit touch capture from a child to the card must not cancel the drag');
 t.document.handlers.pointercancel({pointerId:4});
 await t.document.handlers.pointerup({clientX:230,clientY:200,pointerId:4});assert.equal(t.calls.writes,0);assert.equal(card.style.transform,'');
 start();t.document.handlers.pointermove({clientX:180,clientY:200,pointerId:4});
 await t.ui.repaintCachedDiscovery({refill:false});await t.document.handlers.pointerup({clientX:230,clientY:200,pointerId:4});
 assert.equal(t.calls.writes,0,'A replaced DOM card never submits a decision for its successor');
 const next=t.document.getElementById('candidate'),nextTarget={closest:selector=>selector==='#candidate'?next:null};
 t.document.handlers.pointerdown({target:nextTarget,clientX:100,clientY:200,pointerId:5,isPrimary:true,button:0});
 t.document.handlers.pointermove({clientX:180,clientY:200,pointerId:5});
 await t.document.handlers.pointerup({clientX:230,clientY:200,pointerId:5});
 assert.equal(t.calls.writes,1);assert.equal(next.style.transform,'');
 await t.document.handlers.pointerup({clientX:230,clientY:200,pointerId:5});assert.equal(t.calls.writes,1,'A second release cannot submit the same gesture again');
});

test('an acknowledged buffered decision cancels an older refresh without reopening a blocking account read',async()=>{
 const t=await bufferedDiscoveryFixture(),original=t.model.decide,baseline=t.local.getState();
 let posts=0,releaseWrite;const readReleases=[];
 t.model.decide=async(...args)=>{if(posts++===0)await new Promise(resolve=>{releaseWrite=resolve;});return original(...args);};
 const first=t.click({action:'like'});await settle();assert.equal(posts,1);
 t.model.getState=async()=>{t.calls.state++;return await new Promise(resolve=>{readReleases.push(()=>resolve(baseline));});};
 const initialReads=t.calls.state,refresh=t.ui.render({preserve:true});await settle();assert.equal(t.calls.state,initialReads+1);
 try{
  releaseWrite();await first;await settle();
  assert.equal(t.calls.state,initialReads+1,'Closing an absent modal must not restart the canceled account request');
  await t.click({action:'pass'});assert.equal(posts,2,'The next buffered card remains decidable while the retired GET is still pending');
 }finally{for(const release of readReleases)release();await refresh;await settle();}
 assert.equal(t.ui.getModelState().credits,91,'A retired snapshot cannot overwrite the acknowledged balance');
});

test('personal data reuses registration privacy without an editable account type',async()=>{
 for(const hosted of [false,true]){
  const t=await setup({hosted,authenticated:true,hash:'#settings'}),app=t.document.getElementById('app').innerHTML,html=app.match(/<form\b[^>]*id="profile-form"[^>]*>([\s\S]*?)<\/form>/)?.[1];
  assert.ok(html);assert.equal(t.document.getElementById('f-name').required,true);assert.equal(t.document.getElementById('f-lastName').required,false);
  for(const id of ['f-lastName','f-email','f-phone']){
   assert.equal(t.document.getElementById(id).getAttribute('aria-describedby'),id+'-privacy');
   const start=html.indexOf('id="'+id+'-privacy"'),end=html.indexOf('</small>',start),hint=html.slice(start,end);
   assert.ok(start>=0&&end>start);assert.match(hint,/phone-privacy-inline/);assert.match(hint,/<svg\b/);assert.match(hint,/class="sr-only">Rejtve marad/);
  }
  assert.equal(t.document.getElementById('f-email').required,true);assert.equal(t.document.getElementById('f-phone').required,true);
  assert.equal((html.match(/class="registration-privacy-notice"/g)||[]).length,1);
  assert.match(html,/Elérhetőségeid rejtve maradnak\. Te döntöd el, hogy kivel akarod felvenni a kapcsolatot\. Adataidat sem ingatlanirodának, sem egyéb harmadik félnek nem adjuk ki\./);
  assert.doesNotMatch(html,/name="accountType"/);
 }
});
test('incoming and mutual-interest empty states follow the active profile kind',async()=>{
 for(const kind of ['search','property']){
  const raw=incomingFixture();raw.decisions=[];raw.matches=[];raw.active={kind,id:kind==='property'?'own-p1':'own-s1'};
  const t=await setup({initialRaw:raw});await t.click({page:'incoming'});
  let html=t.document.getElementById('app').innerHTML;assert.ok(html.includes('<h2>'+(kind==='property'?'Még nincs beérkező érdeklődés':'Még nincs beérkező ingatlan')+'</h2>'));
  assert.ok(html.includes('<p>'+(kind==='property'?'Ha valakinek megtetszik az ingatlanod, itt fog megjelenni.':'Ha valakinek van számodra olyan ingatlana, ami a keresésed alapján érdekes lehet, itt fog megjelenni.')+'</p>'));
  await t.click({page:'matches'});
  html=t.document.getElementById('app').innerHTML;assert.ok(html.includes('<h1>Akikkel kölcsönös az érdeklődés</h1>'));
  assert.ok(html.includes('<h2>'+(kind==='property'?'Még nincs olyan ingatlankereső, akivel kölcsönös az érdeklődés az aktuális ingatlanodat illetően.':'Még nincs olyan ingatlantulajdonos, akivel kölcsönös az érdeklődés az aktuális keresésedet illetően.')+'</h2>'));
  assert.match(t.document.getElementById('matches-nav-button').getAttribute('aria-label'),/^Kölcsönös érdeklődés/);
  assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Itt kezdődnek az igazi beszélgetések\./);
 }
});

test('empty discovery distinguishes initially empty and exhausted profiles and exposes private per-profile alert settings',async()=>{
 const baseline=createModel({getItem:()=>null,setItem(){}}).getState();
 for(const kind of ['search','property']){
  const active={kind,id:kind==='search'?'own-s1':'own-p1'},snapshot={...baseline,active},writes=[];let reads=0;
  const ui=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>{reads++;return structuredClone(snapshot);},recommendations:async()=>({active,items:[],stage:'empty',hasJudged:false,hasRejected:false}),setDiscoveryAlerts:async(k,id,enabled)=>{writes.push({k,id,enabled});snapshot[k==='property'?'properties':'searches'].find(row=>row.id===id).discoveryAlertsEnabled=enabled;return {kind:k,id,enabled};}}});
  let html=ui.document.getElementById('app').innerHTML;
  assert.ok(html.includes(kind==='search'?'Még nincs a keresésed alapján szóba jöhető ingatlan.':'Még nincs olyan, aki a te ingatlanodhoz hasonlót keres.'));
  assert.match(html,/data-action="discovery-alert-toggle"/);assert.doesNotMatch(html,/data-action="review-rejected"/);
  const initialReads=reads;await ui.click({action:'discovery-alert-toggle',kind,id:active.id,enabled:'true'});
  assert.deepEqual(writes,[{k:kind,id:active.id,enabled:true}]);assert.equal(reads,initialReads,'Subscription preferences do not reread the workspace or rankings');
  assert.match(ui.document.getElementById('app').innerHTML,/Értesítünk, ha új ajánlások érkeznek/);assert.doesNotMatch(ui.document.getElementById('app').innerHTML,/Az értesítést a saját profiljaidnál bármikor kikapcsolhatod\./,'Enabled alerts omit the redundant settings reminder');
  await ui.click({page:kind==='search'?'searches':'properties'});
  assert.match(ui.document.getElementById('app').innerHTML,/Ajánlásértesítések kikapcsolása/);
  await ui.click({action:'discovery-alert-toggle',kind,id:active.id,enabled:'false'});assert.equal(writes.at(-1).enabled,false);
 }
});
test('a search detail with a search active opens the seller-profile chooser before any creation or activation',async()=>{
 const key=publicSourceKey('search','f'),detail={kind:'search',key,sourceKey:key,title:'Kertes otthont keresek',listing:{type:'Lakás',locations:['Debrecen'],maxPrice:70},prefill:{type:'Lakás',locations:[getLocation('city:Debrecen')],maxPrice:70}},queries=[];
 const t=await setup({hash:'#listing/search/'+key,fetchPublicListing:async()=>detail,getListingContext:async()=>({active:{kind:'search',id:'own-s1',title:'Aktív keresésem'},unavailableReason:'opposite_profile_required',item:null,canDecide:false}),getListingEntry:async(kind,source,options)=>{queries.push({kind,source,options});return{kind:'property',active:null,alternatives:[],total:0,connection:null};}}),before=t.model.getState();
 const html=t.document.getElementById('app').innerHTML;assert.match(html,/Ilyen ingatlanom van/);assert.match(html,/Melyik ingatlanoddal érdeklődnél/);assert.match(html,/data-action="public-listing-profiles"/);assert.match(html,/data-action="public-listing-new-profile" data-kind="property"/);await t.click({action:'onboarding-start',kind:'property',source:key});await settle();
 assert.match(t.document.getElementById('modal-root').innerHTML,/Melyik ingatlanod lehet megfelelő ehhez a kereséshez\?/);assert.match(t.document.getElementById('modal-root').innerHTML,/data-action="listing-entry-new"/);assert.equal(t.document.getElementById('entity-form'),null);
 assert.equal(queries.length,1);assert.equal(queries[0].kind,'search');assert.equal(queries[0].source,key);assert.deepEqual(t.model.getState().active,before.active);assert.equal(t.model.getState().properties.length,before.properties.length);assert.equal(t.model.getState().credits,before.credits);
 await t.click({action:'listing-entry-new'});await settle();assert.ok(t.document.getElementById('entity-form'));assert.equal(t.document.getElementById('f-type').value,'Lakás');assert.deepEqual(t.model.getState().active,before.active);assert.equal(t.model.getState().properties.length,before.properties.length,'An explicit new choice opens the source-prefilled local wizard before saving');
});
test('empty discovery always offers the exact active public listing as the first sharing option without a network or credit mutation',async()=>{
 for(const kind of ['property','search'])for(const judged of [false,true]){
  const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState();snapshot.active={kind,id:kind==='property'?'own-p1':'own-s1'};
  const own=snapshot[kind==='property'?'properties':'searches'].find(item=>item.id===snapshot.active.id),shares=[];let stateReads=0,feedReads=0,writes=0;
  const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>{stateReads++;return structuredClone(snapshot);},recommendations:async()=>{feedReads++;return{active:snapshot.active,items:[],stage:'empty',hasJudged:judged,hasRejected:judged};},decide:async()=>{writes++;}}});
  const html=t.document.getElementById('app').innerHTML;
  assert.ok(html.indexOf('data-action="discovery-share"')<html.indexOf('data-action="discovery-alert-toggle"'));assert.ok(html.includes(kind==='property'?'Megosztom az ingatlanomat, hogy több érdeklődőt vonzzak be':'Megosztom a keresésemet, hogy több érdeklődőt vonzzak be'));
  if(judged)assert.match(html,/data-action="review-rejected"/);
  t.ctx.navigator={share:async data=>shares.push(data)};const before={stateReads,feedReads,credits:t.ui.getModelState().credits};
  await t.click({action:'discovery-share',kind,id:own.id});assert.deepEqual(JSON.parse(JSON.stringify(shares)),[{title:own.title,url:'https://test.example'+publicListingHelpers.listingHref(kind,own.publicListingKey)}]);
  assert.equal(stateReads,before.stateReads);assert.equal(feedReads,before.feedReads);assert.equal(writes,0);assert.equal(t.ui.getModelState().credits,before.credits);
  await t.click({action:'discovery-share',kind:kind==='search'?'property':'search',id:own.id});assert.equal(shares.length,1,'A stale or wrong active-profile button cannot share another profile');
 }
});
test('sharing uses clipboard on desktop, manual selection if denied, and treats native cancellation as a no-op',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),active=snapshot.active,own=snapshot.searches.find(item=>item.id===active.id),copies=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>snapshot,recommendations:async()=>({active,items:[],stage:'empty'})}});
 t.ctx.navigator={clipboard:{writeText:async url=>copies.push(url)}};await t.click({action:'discovery-share',...active});assert.deepEqual(copies,['https://test.example'+publicListingHelpers.listingHref(active.kind,own.publicListingKey)]);assert.equal(t.document.querySelector('.modal'),null);
 t.ctx.navigator.clipboard.writeText=async()=>{throw new Error('Permission denied');};await t.click({action:'discovery-share',...active});const input=t.document.getElementById('listing-share-url');assert.ok(input);assert.equal(input.value,copies[0]);assert.notEqual(input.getAttribute('readonly'),null);await t.click({action:'close'});
 t.ctx.navigator={share:async()=>{const error=new Error('Cancelled');error.name='AbortError';throw error;}};await t.click({action:'discovery-share',...active});assert.equal(t.document.querySelector('.modal'),null);
});
test('a late failed native share cannot replace or reopen a dialog after an intervening workflow',async()=>{
 for(const closeDialog of [false,true]){
  const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),active=snapshot.active;let fail;
  const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>snapshot,recommendations:async()=>({active,items:[],stage:'empty'})}});
  t.ctx.navigator={share:()=>new Promise((_resolve,reject)=>{fail=reject;})};const pending=t.click({action:'discovery-share',...active});await settle();t.ui.openModal('<h2>Másik feladat</h2>');if(closeDialog)await t.click({action:'close'});fail(new Error('Unavailable'));await pending;
  if(closeDialog)assert.equal(t.document.querySelector('.modal'),null);else assert.match(t.document.getElementById('modal-root').innerHTML,/Másik feladat/);assert.equal(t.document.getElementById('listing-share-url'),null);
 }
});
test('rejected discovery uses bounded review continuation, local skip and explicit rejection release',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),active=snapshot.active,original=local.feed()[0],reads=[],writes=[];let ordinary=0;
 const rejected={...original,myDecision:'passed',myDecisionId:'11111111-1111-4111-8111-111111111111',myDecisionAt:new Date(Date.now()-86400000).toISOString(),oppositeDecisionLiked:null};
 const ui=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>snapshot,recommendations:async options=>{reads.push(options);return options?.reviewRejected?{active,items:options.cursor?[]:[rejected],stage:options.cursor?'empty':'exact',hasJudged:true,hasRejected:true,reviewRejected:true,nextCursor:options.cursor?null:'next-rejected-page'}:{active,items:[],stage:'empty',hasJudged:true,hasRejected:true};},decide:async()=>{ordinary++;return {recorded:true};},changeDecision:async(item,action,options)=>{writes.push({item,action,options});return {recorded:true,sourceDecisionId:item.myDecisionId,myDecision:null,decisionId:null,charged:0,credits:snapshot.credits,hasRejected:false};}}});
 assert.match(ui.document.getElementById('app').innerHTML,/Egyelőre minden, a keresésed alapján szóba jöhető ingatlant végignéztél/);
 await ui.click({action:'review-rejected'});assert.equal(reads.at(-1).reviewRejected,true);assert.match(ui.document.getElementById('app').innerHTML,/Vegyük fel/);
 await ui.click({action:'review-rejected-next'});await settle();assert.equal(ordinary,0);assert.equal(writes.length,0);assert.equal(reads.at(-1).cursor,'next-rejected-page');
 const second=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>snapshot,recommendations:async options=>options?.reviewRejected?{active,items:[rejected],stage:'exact',reviewRejected:true}:{active,items:[],stage:'empty',hasJudged:true,hasRejected:true},decide:async(item,liked,options)=>{writes.push({item,action:'normal-interest',options});return {recorded:true,myDecision:liked?'liked':'passed',charged:0,credits:snapshot.credits};},changeDecision:async(item,action,options)=>{writes.push({item,action,options});return {recorded:true,sourceDecisionId:item.myDecisionId,myDecision:null,decisionId:null,charged:0,credits:snapshot.credits,hasRejected:false};}}});
 await second.click({action:'review-rejected'});const priorWrites=writes.length;await second.click({action:'decision-change',kind:rejected.kind,id:rejected.id,change:'release',decisionId:'retired-negative'});assert.equal(writes.length,priorWrites,'A stale source button cannot change a replacement judgment');await second.click({action:'decision-change',kind:rejected.kind,id:rejected.id,change:'release',decisionId:rejected.myDecisionId});
 assert.equal(writes.at(-1).action,'release');assert.match(writes.at(-1).options.requestId,/^[a-f0-9-]{36}$/i);assert.equal(second.ui.getRecommendations()[0].myDecision,null);assert.match(second.document.getElementById('app').innerHTML,/data-action="like"/);
 await second.click({action:'like'});assert.equal(writes.at(-1).action,'normal-interest');assert.equal(writes.at(-1).options.listingKey,rejected.publicListingKey,'A deliberately reviewed, released listing uses its verified direct-listing identity');
});
test('incoming history separates rejected requests after expired requests and keeps expired new labels muted',async()=>{
 const local=createModel({getItem:()=>JSON.stringify(incomingFixture()),setItem(){}}),snapshot=local.getState(),rows=local.incomingLikes().items,at=new Date().toISOString();
 const items=[{...rows[0],status:'pending',isExpired:false,expiresAt:new Date(Date.now()+86400000).toISOString()},{...rows[1],status:'expired',isExpired:true,expiresAt:new Date(Date.now()-86400000).toISOString()},{...rows[0],id:'rejected-history',status:'rejected',myDecision:'passed',myDecisionAt:at,rejectedAt:at}];
 const ui=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>snapshot,incomingLikes:async()=>({active:snapshot.active,items,total:3,hasMore:false})}});await ui.click({page:'incoming'});
 const html=ui.document.getElementById('app').innerHTML;assert.ok(html.indexOf('Lejárt kérelmek')<html.indexOf('Elutasított kérelmek'));assert.match(html,/is-rejected/);assert.match(html,/Elutasítva/);assert.match(html,/Lejárt: <time/,'The expiry prefix and its date keep a visible separator');
 const css=await fs.readFile(new URL('../dist/style.css',import.meta.url),'utf8');assert.match(css,/\.connection-card\.is-expired \.activity-new-label\{[^}]*background:#dfe2dc/);
});

test('the last rejected review card with no continuation leaves an actionable empty discovery',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),active=snapshot.active,item={...local.feed()[0],myDecision:'passed',myDecisionId:'11111111-1111-4111-8111-111111111111',myDecisionAt:new Date().toISOString()};
 const ui=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>snapshot,recommendations:async options=>options?.reviewRejected?{active,items:[item],stage:'exact',reviewRejected:true,nextCursor:null}:{active,items:[],stage:'empty',hasJudged:true,hasRejected:true}}});
 await ui.click({action:'review-rejected'});await ui.click({action:'review-rejected-next'});await settle();
 const html=ui.document.getElementById('app').innerHTML;assert.match(html,/data-action="discovery-alert-toggle"/);assert.doesNotMatch(html,/Ajánlatok frissítése…/);assert.equal(ui.ui.getRecommendations().length,0);
});

test('releasing an API already_passed context restores normal detail decisions without another listing read',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),candidate=local.feed()[0],key=candidate.publicListingKey;let writes=0,contextReads=0;
 const prior={...candidate,myDecision:'passed',myDecisionId:'11111111-1111-4111-8111-111111111111',myDecisionAt:new Date(Date.now()-86400000).toISOString(),oppositeDecisionLiked:null};
 const context={available:true,active:snapshot.active,item:prior,myDecision:'passed',myDecisionId:prior.myDecisionId,myDecisionAt:prior.myDecisionAt,compatible:true,canDecide:false,unavailableReason:'already_passed',credits:snapshot.credits,likeCost:0};
 const ui=await setup({hosted:true,authenticated:true,hash:'#listing/property/'+key,getListingContext:async()=>{contextReads++;return context;},apiOverrides:{getState:async()=>snapshot,changeDecision:async()=>{writes++;return {recorded:true,sourceDecisionId:prior.myDecisionId,decisionId:null,myDecision:null,charged:0,credits:snapshot.credits,hasRejected:false};}}});
 assert.match(ui.document.getElementById('app').innerHTML,/Vegyük fel/);
 const initial=contextReads;await ui.click({action:'decision-change',kind:'property',id:candidate.id,change:'release'});
 assert.equal(writes,1);assert.equal(contextReads,initial);const released=ui.ui.getPublicListingContext();assert.equal(released.myDecision,null);assert.equal(released.myDecisionId,null);assert.equal(released.unavailableReason,null);assert.equal(released.canDecide,true);assert.match(publicListingHelpers.listingDecisionMarkup(released,{kind:'property'}),/data-action="public-listing-decision"/);
});

test('a replayed release reconciles only its pair instead of erasing a newer judgment from another tab',async()=>{
 for(const choice of ['passed','liked']){
  const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),active=snapshot.active,original=local.feed()[0],at=new Date().toISOString();
  const old={...original,myDecision:'passed',myDecisionId:'11111111-1111-4111-8111-111111111111',myDecisionAt:at},fresh={...original,myDecision:choice,myDecisionId:'22222222-2222-4222-8222-222222222222',myDecisionAt:at};
  let reads=0,writes=0;
  const ui=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>snapshot,recommendations:async options=>options?.reviewRejected?{active,items:[old],stage:'exact',reviewRejected:true,nextCursor:null}:{active,items:[],stage:'empty',hasJudged:true,hasRejected:true},changeDecision:async()=>{writes++;return {recorded:false,sourceDecisionId:old.myDecisionId,decisionId:null,myDecision:null,charged:0,credits:snapshot.credits,hasRejected:choice==='passed'};},getListingContext:async()=>{reads++;return {available:true,active,item:fresh,myDecision:choice,myDecisionId:fresh.myDecisionId,myDecisionAt:at,compatible:true,compatibilityScore:100,unavailableReason:'already_'+choice,canDecide:false};}}});
  await ui.click({action:'review-rejected'});await ui.click({action:'decision-change',kind:old.kind,id:old.id,change:'release',decisionId:old.myDecisionId});
  assert.equal(writes,1);assert.equal(reads,1,'Only an idempotent replay needs one current pair context');
  if(choice==='passed'){assert.equal(ui.ui.getRecommendations()[0].myDecisionId,fresh.myDecisionId);assert.equal(ui.ui.getRecommendations()[0].myDecision,'passed');}
  else assert.equal(ui.ui.getRecommendations().length,0,'A newer positive judgment removes the stale rejected card');
 }
});

test('a public rejection release updates its buffered review card before returning to discovery',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),active=snapshot.active,original=local.feed()[0],at=new Date().toISOString();
 const prior={...original,likedYou:false,myDecision:'passed',myDecisionId:'11111111-1111-4111-8111-111111111111',myDecisionAt:at,oppositeDecisionLiked:null};
 const context={available:true,active,item:prior,myDecision:'passed',myDecisionId:prior.myDecisionId,myDecisionAt:at,compatible:true,compatibilityScore:100,canDecide:false,unavailableReason:'already_passed',credits:snapshot.credits,likeCost:0};
 let writes=0,ordinary=0,contextReads=0,released=false,holdReturnRead=false,releaseReturnRead;const readContext=async()=>{contextReads++;return context;};
 const ui=await setup({hosted:true,authenticated:true,hash:'#discover',getListingContext:readContext,apiOverrides:{getState:async()=>{if(holdReturnRead)await new Promise(resolve=>{releaseReturnRead=resolve;});return snapshot;},recommendations:async options=>options?.reviewRejected?{active,items:released?[]:[prior],stage:released?'empty':'exact',hasJudged:!released,hasRejected:!released,reviewRejected:true,nextCursor:null}:{active,items:[],stage:'empty',hasJudged:true,hasRejected:true},decide:async()=>{ordinary++;return {recorded:true};},changeDecision:async()=>{writes++;released=true;return {recorded:true,sourceDecisionId:prior.myDecisionId,decisionId:null,myDecision:null,myDecisionAt:null,decidedAt:at,charged:0,credits:snapshot.credits,hasRejected:false};},getListingContext:readContext}});
 await ui.click({action:'review-rejected'});ui.ui.openDetails();await settle();assert.ok(ui.document.getElementById('public-listing'));const initialReads=contextReads;
 await ui.click({action:'decision-change',kind:prior.kind,id:prior.id,change:'release',decisionId:prior.myDecisionId});assert.equal(writes,1);assert.equal(contextReads,initialReads,'A fresh acknowledged release performs no pair reread');assert.equal(ui.ui.getRecommendations()[0].myDecision,null);assert.equal(ui.ui.getRecommendations()[0].myDecisionId,null);assert.equal(ui.ui.getRecommendations()[0].myDecisionAt,null);
 holdReturnRead=true;try{await ui.click({action:'public-listing-back'});await settle();assert.equal(ui.ctx.location.hash,'#discover');await ui.ui.repaintCachedDiscovery({refill:false});const html=ui.document.getElementById('app').innerHTML;assert.match(html,/data-action="like"/);assert.match(html,/data-action="pass"/);assert.doesNotMatch(html,/data-action="decision-change"|Elutasítás feloldása/);assert.equal(writes,1);assert.equal(ordinary,0,'Returning to discovery never submits another decision');}finally{holdReturnRead=false;releaseReturnRead?.();await settle();}assert.doesNotMatch(ui.document.getElementById('app').innerHTML,/data-decision-id="11111111-1111-4111-8111-111111111111"/,'The authoritative Back refresh cannot restore a retired decision');
});

test('public replay reconciliation updates or consumes the buffered source using the current pair judgment',async()=>{
 for(const choice of [null,'passed','liked']){
  const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),active=snapshot.active,original=local.feed()[0],at=new Date().toISOString();
  const prior={...original,likedYou:false,myDecision:'passed',myDecisionId:'11111111-1111-4111-8111-111111111111',myDecisionAt:at,oppositeDecisionLiked:null},fresh={...original,myDecision:choice,myDecisionId:choice?'22222222-2222-4222-8222-222222222222':null,myDecisionAt:choice?at:null};
  const context=item=>({available:true,active,item,myDecision:item.myDecision,myDecisionId:item.myDecisionId,myDecisionAt:item.myDecisionAt,compatible:true,compatibilityScore:100,canDecide:!item.myDecision,unavailableReason:item.myDecision?'already_'+item.myDecision:null,credits:snapshot.credits,likeCost:0});
  let reads=0,writes=0;const readContext=async()=>context(++reads===1?prior:fresh);
  const ui=await setup({hosted:true,authenticated:true,hash:'#discover',getListingContext:readContext,apiOverrides:{getState:async()=>snapshot,recommendations:async options=>options?.reviewRejected?{active,items:[prior],stage:'exact',hasJudged:true,hasRejected:true,reviewRejected:true,nextCursor:null}:{active,items:[],stage:'empty',hasJudged:true,hasRejected:true},changeDecision:async()=>{writes++;return {recorded:false,sourceDecisionId:prior.myDecisionId,decisionId:null,myDecision:null,charged:0,credits:snapshot.credits};},getListingContext:readContext}});
  await ui.click({action:'review-rejected'});ui.ui.openDetails();await settle();await ui.click({action:'decision-change',kind:prior.kind,id:prior.id,change:'release',decisionId:prior.myDecisionId});
  assert.equal(writes,1);assert.equal(reads,2,'A replay reads exactly one fresh pair after opening the detail');
  if(choice==='liked')assert.equal(ui.ui.getRecommendations().length,0,'A current positive judgment consumes the buffered rejected source');
  else{assert.equal(ui.ui.getRecommendations()[0].myDecision,choice);assert.equal(ui.ui.getRecommendations()[0].myDecisionId,fresh.myDecisionId);assert.equal(ui.ui.getRecommendationPage().items[0].myDecisionId,fresh.myDecisionId);}
 }
});

test('an explicit resend retry reuses its receipt after a balance refresh while a new zero-credit action remains blocked',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}});local.activate('property','own-p1');
 const snapshot={...local.getState(),credits:2},active=snapshot.active,original=local.feed().find(item=>!item.likedYou),at=new Date().toISOString();
 const prior={...original,likedYou:false,myDecision:'liked',myDecisionId:'11111111-1111-4111-8111-111111111111',myDecisionAt:new Date(Date.now()-15*86400000).toISOString(),oppositeDecisionLiked:null},fresh={...prior,myDecisionId:'22222222-2222-4222-8222-222222222222',myDecisionAt:at};
 const context=item=>({available:true,active,item,myDecision:item.myDecision,myDecisionId:item.myDecisionId,myDecisionAt:item.myDecisionAt,compatible:true,compatibilityScore:100,canDecide:false,unavailableReason:'already_liked',credits:snapshot.credits,likeCost:2});
 let reads=0;const calls=[],readContext=async()=>context(++reads===1?prior:fresh);
 const ui=await setup({hosted:true,authenticated:true,hash:'#listing/search/'+prior.publicListingKey,getListingContext:readContext,apiOverrides:{getState:async()=>snapshot,getListingContext:readContext,changeDecision:async(item,action,options)=>{calls.push({item,action,options});if(calls.length===1)throw new Error('Az elfogadott kérés válasza elveszett.');return {recorded:false,sourceDecisionId:prior.myDecisionId,decisionId:fresh.myDecisionId,myDecisionId:fresh.myDecisionId,myDecision:'liked',myDecisionAt:at,charged:0,credits:0};}}});
 const initialReads=reads;await ui.click({action:'decision-change',kind:prior.kind,id:prior.id,change:'resend',decisionId:prior.myDecisionId});assert.equal(calls.length,1);assert.equal(reads,initialReads);
 ui.ui.getModelState().credits=0; // A compact authoritative balance refresh can arrive before an explicit retry.
 await ui.click({action:'decision-change',kind:prior.kind,id:prior.id,change:'resend',decisionId:prior.myDecisionId});
 assert.equal(calls.length,2,'A known request identity can reconcile without buying credits again');assert.equal(calls[0].options.requestId,calls[1].options.requestId);assert.match(calls[1].options.requestId,/^[a-f0-9-]{36}$/i);assert.equal(reads,initialReads+1,'Only the replay reads its current pair context');assert.equal(ui.ui.getPublicListingContext().myDecisionId,fresh.myDecisionId);assert.equal(ui.ui.getModelState().credits,0);assert.doesNotMatch(ui.document.getElementById('modal-root').innerHTML,/Kreditekre van szükséged/);
 let newWrites=0;const empty=await setup({hosted:true,authenticated:true,hash:'#listing/search/'+prior.publicListingKey,getListingContext:async()=>context(prior),apiOverrides:{getState:async()=>({...snapshot,credits:0}),changeDecision:async()=>{newWrites++;return {recorded:true};}}});
 await empty.click({action:'decision-change',kind:prior.kind,id:prior.id,change:'resend',decisionId:prior.myDecisionId});assert.equal(newWrites,0,'A new paid action still checks its zero balance before a POST');assert.match(empty.document.getElementById('modal-root').innerHTML,/Kreditekre van szükséged/);
});

test('touch discovery confirmations dismiss horizontally without deciding or retiring a newer receipt',async()=>{
 let writes=0;const t=await setup({hosted:true,authenticated:true,hash:'#discover',captureTimers:true,apiOverrides:{decide:async()=>{writes++;return {recorded:true,charged:0,feedbackPrompt:null};}}});
 const pointer=(element,type,x,y,{id=7,pointerType='touch'}={})=>element.dispatchEvent({type,pointerId:id,pointerType,isPrimary:true,button:0,clientX:x,clientY:y,cancelable:true,preventDefault(){this.defaultPrevented=true;}});
 await t.click({action:'like'});const first=t.document.getElementById('discovery-interest-feedback'),firstExpiry=t.timers.findLast(timer=>timer.delay===5000);
 pointer(first,'pointerdown',100,100,{pointerType:'mouse'});pointer(first,'pointermove',180,100,{pointerType:'mouse'});pointer(first,'pointerup',180,100,{pointerType:'mouse'});
 assert.equal(t.document.getElementById('discovery-interest-feedback'),first,'A mouse drag does not add a desktop dismissal gesture');
 pointer(first,'pointerdown',100,100);pointer(first,'pointermove',105,170);pointer(first,'pointerup',105,170);
 assert.equal(t.document.getElementById('discovery-interest-feedback'),first,'Vertical page scrolling never dismisses a receipt');
 pointer(first,'pointerdown',100,100);pointer(first,'pointermove',120,100);pointer(first,'pointerup',120,100);
 assert.ok(!first.classList.contains('is-dismissed'),'A short tap jitter leaves the message readable');
 pointer(first,'pointerdown',100,100);pointer(first,'pointermove',160,100);pointer(first,'pointercancel',160,100);
 assert.ok(!first.classList.contains('is-swipe-dragging'));assert.ok(!first.classList.contains('is-dismissed'),'A canceled gesture restores its receipt');
 pointer(first,'pointerdown',100,100);pointer(first,'pointermove',45,102);assert.equal(first.style['--discovery-feedback-drag'],'-55px');pointer(first,'pointerup',45,102);
 const dismissed=t.timers.findLast(timer=>timer.delay===180);assert.ok(dismissed);assert.ok(first.classList.contains('is-dismissed'));assert.match(first.style['--discovery-feedback-dismiss'],/^-/);
 assert.equal(writes,1,'Swiping a receipt never answers the next recommendation');
 await t.click({action:'like'});const latest=t.document.getElementById('discovery-interest-feedback');assert.notEqual(latest,first);
 dismissed.callback();firstExpiry.callback();assert.equal(t.document.getElementById('discovery-interest-feedback'),latest,'The dismissed receipt and its old timer cannot remove a new acknowledgement');
 pointer(latest,'pointerdown',100,100,{pointerType:'pen'});pointer(latest,'pointermove',175,102,{pointerType:'pen'});pointer(latest,'pointerup',175,102,{pointerType:'pen'});
 assert.match(latest.style['--discovery-feedback-dismiss'],/^[1-9]/);t.timers.findLast(timer=>timer.delay===180).callback();
 assert.equal(t.document.getElementById('discovery-interest-feedback'),null);assert.equal(writes,2);
});
test('reduced-motion touch dismissal removes only its current receipt without waiting for an exit animation',async()=>{
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',mobile:true,captureTimers:true,apiOverrides:{decide:async()=>({recorded:true,charged:0,feedbackPrompt:null})}});
 await t.click({action:'like'});const notice=t.document.getElementById('discovery-interest-feedback'),before=t.timers.length;
 for(const [type,x]of [['pointerdown',120],['pointermove',175],['pointerup',175]])notice.dispatchEvent({type,pointerId:2,pointerType:'touch',isPrimary:true,button:0,clientX:x,clientY:100,cancelable:true,preventDefault(){}});
 assert.equal(t.document.getElementById('discovery-interest-feedback'),null);assert.ok(t.timers.slice(before).every(timer=>timer.delay!==180));
});
test('both exhausted discovery headings start with Egyelőre and use a circular refresh icon',async()=>{
 const baseline=createModel({getItem:()=>null,setItem(){}}).getState();
 for(const kind of ['search','property']){
  const active={kind,id:kind==='search'?'own-s1':'own-p1'},snapshot={...baseline,active};
  const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>structuredClone(snapshot),recommendations:async()=>({active,items:[],stage:'empty',hasJudged:true,hasRejected:true})}});
  const html=t.document.getElementById('app').innerHTML;
  assert.ok(html.includes(kind==='search'?'Egyelőre minden, a keresésed alapján szóba jöhető ingatlant végignéztél':'Egyelőre minden potenciális érdeklődőt végignéztél az ingatlanodra'));
  assert.doesNotMatch(html,/végignéztél egyelőre/);
  const review=html.match(/<button class="discovery-review-button"[\s\S]*?<\/button>/)?.[0];assert.ok(review);
  assert.match(review,/<path d="M23 4v6h-6M1 20v-6h6/,'Review has its own refresh path instead of falling back to the house icon');
 }
});


test('rejected discovery sends a contact request directly from its button or positive gesture path and advances once',async()=>{
 for(const method of ['button','gesture-path']){
  const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),active=snapshot.active,original=local.feed()[0],at=new Date().toISOString(),changes=[];let ordinary=0,stateReads=0,pairReads=0;
  const first={...original,myDecision:'passed',myDecisionId:'11111111-1111-4111-8111-111111111111',myDecisionAt:at,oppositeDecisionLiked:null},second={...first,id:'next-rejected',pair:{...first.pair,[first.kind==='property'?'propertyId':'searchId']:'next-rejected'},myDecisionId:'22222222-2222-4222-8222-222222222222'};
  const ui=await setup({hosted:true,authenticated:true,hash:'#discover',captureTimers:true,apiOverrides:{getState:async()=>{stateReads++;return snapshot;},recommendations:async options=>options?.reviewRejected?{active,items:[first,second],stage:'exact',hasJudged:true,hasRejected:true,reviewRejected:true,nextCursor:null}:{active,items:[],stage:'empty',hasJudged:true,hasRejected:true},decide:async()=>{ordinary++;return {recorded:true};},getListingContext:async()=>{pairReads++;throw new Error('Unexpected pair read');},changeDecision:async(item,action,options)=>{changes.push({item,action,options});return {recorded:true,sourceDecisionId:item.myDecisionId,decisionId:'33333333-3333-4333-8333-333333333333',myDecision:'liked',myDecisionAt:at,charged:0,credits:snapshot.credits};}}});
  await ui.click({action:'review-rejected'});const reads=stateReads,html=ui.document.getElementById('app').innerHTML;
  assert.match(html,/data-change="reconsider"/);assert.match(html,/Lássuk a<br>\nkövetkezőt!/);assert.match(html,/Vegyük fel<br>\na kapcsolatot!/);assert.doesNotMatch(html,/class="decision is-selected"/,'A previous rejection is context, not a preselected new decision');
  await ui.click(method==='button'?{action:'decision-change',kind:first.kind,id:first.id,change:'reconsider',decisionId:first.myDecisionId}:{action:'like'});
  assert.equal(changes.length,1);assert.equal(changes[0].action,'reconsider');assert.equal(changes[0].item.myDecisionId,first.myDecisionId);assert.match(changes[0].options.requestId,/^[a-f0-9-]{36}$/i);assert.equal(ordinary,0,'The positive change is one atomic mutation, never release plus ordinary decide');assert.equal(stateReads,reads);assert.equal(pairReads,0);assert.equal(ui.ui.getRecommendations()[0].id,second.id);
  assert.match(ui.document.getElementById('discovery-interest-feedback').innerHTML,/Elküldtük a kapcsolatfelvételi kérelmedet/);
  await ui.click({action:'decision-change',kind:first.kind,id:first.id,change:'reconsider',decisionId:first.myDecisionId});assert.equal(changes.length,1,'A stale source cannot send for the next recommendation');
 }
});

test('a rejected detail opened from discovery keeps its negative action disabled and cannot consume the next review card',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),active=snapshot.active,original=local.feed()[0],at=new Date().toISOString();let writes=0;
 const prior={...original,myDecision:'passed',myDecisionId:'11111111-1111-4111-8111-111111111111',myDecisionAt:at,oppositeDecisionLiked:null},second={...prior,id:'next-review',pair:{...prior.pair,[prior.kind==='property'?'propertyId':'searchId']:'next-review'},myDecisionId:'22222222-2222-4222-8222-222222222222'};
 const context={available:true,active,item:prior,myDecision:'passed',myDecisionId:prior.myDecisionId,myDecisionAt:at,compatible:true,compatibilityScore:100,canDecide:false,unavailableReason:'already_passed',credits:snapshot.credits,likeCost:0};
 const ui=await setup({hosted:true,authenticated:true,hash:'#discover',getListingContext:async()=>context,apiOverrides:{getState:async()=>snapshot,recommendations:async options=>options?.reviewRejected?{active,items:[prior,second],stage:'exact',hasJudged:true,hasRejected:true,reviewRejected:true,nextCursor:null}:{active,items:[],stage:'empty',hasJudged:true,hasRejected:true},changeDecision:async()=>{writes++;throw new Error('Unexpected mutation');},decide:async()=>{writes++;throw new Error('Unexpected mutation');}}});
 await ui.click({action:'review-rejected'});ui.ui.openDetails();await settle();assert.ok(ui.document.getElementById('public-listing'));
 const route=ui.ctx.location.hash,markup=ui.document.getElementById('app').innerHTML;assert.match(markup,/aria-label="Nem az igazi"[^>]* disabled/);assert.match(markup,/decision-pass-caption is-disabled/);assert.doesNotMatch(markup,/class="decision is-selected"/);
 await ui.click({action:'review-rejected-next'});assert.equal(ui.ctx.location.hash,route);assert.ok(ui.document.getElementById('public-listing'));assert.equal(ui.ui.getRecommendations()[0].id,prior.id);assert.equal(ui.ui.getRecommendations()[1].id,second.id);assert.equal(writes,0);assert.equal(prior.myDecision,'passed');
});


test('rejected discovery and detail panels distinguish live request age from rejection age without selecting a new decision',async()=>{
 const plain=value=>String(value).replace(/<svg\b[\s\S]*?<\/svg>/g,'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
 const buttons=markup=>[...markup.matchAll(/<button\b[^>]*data-action="(?:review-rejected-next|decision-change)"[^>]*>/g)].map(match=>match[0]);
 const captions=markup=>[...markup.matchAll(/<span class="decision-caption-text">([\s\S]*?)<\/span>/g)].map(match=>plain(match[1]));
 for(const candidateKind of ['property','search'])for(const status of ['live','expired','none']){
  const local=createModel({getItem:()=>null,setItem(){}});if(candidateKind==='search')local.activate('property','own-p1');
  const snapshot=local.getState(),active=snapshot.active,original=local.feed()[0],at=Date.now(),rejectAt=new Date(at-2*86400000).toISOString(),sentAt=status==='none'?null:new Date(at-(status==='live'?10:15)*86400000).toISOString();let writes=0;
  assert.equal(original.kind,candidateKind);
  const prior={...original,ownerFirstName:'Anna',myDecision:'passed',myDecisionId:'11111111-1111-4111-8111-111111111111',myDecisionAt:rejectAt,oppositeDecisionLiked:status==='none'?null:true,oppositeDecisionAt:sentAt};
  const context={available:true,active,item:prior,myDecision:'passed',myDecisionId:prior.myDecisionId,myDecisionAt:rejectAt,compatible:true,compatibilityScore:100,canDecide:false,unavailableReason:'already_passed',credits:snapshot.credits,likeCost:candidateKind==='property'?0:2};
  const ui=await setup({hosted:true,authenticated:true,hash:'#discover',captureTimers:true,getListingContext:async()=>context,apiOverrides:{getState:async()=>snapshot,recommendations:async options=>options?.reviewRejected?{active,items:[prior],stage:'exact',hasJudged:true,hasRejected:true,reviewRejected:true,nextCursor:null}:{active,items:[],stage:'empty',hasJudged:true,hasRejected:true},changeDecision:async()=>{writes++;throw new Error('Displaying a previous rejection must not change it');},decide:async()=>{writes++;throw new Error('Displaying a previous rejection must not submit another decision');}}});
  await ui.click({action:'review-rejected'});let markup=ui.document.getElementById('app').innerHTML,choices=buttons(markup),labels=captions(markup);
  assert.equal(choices.length,2);for(const button of choices){assert.match(button,/aria-pressed="false"/);assert.doesNotMatch(button,/is-selected| disabled/);}assert.equal(labels[0],'Lássuk a következőt!');
  if(status==='live'){assert.match(markup,/Anna kapcsolatfelvételi kérelmét 2 napja elutasítottad\./,'The banner describes the rejection age, not the ten-day-old sending date');assert.equal(labels[1],'Mégis elfogadom, vegyük fel a kapcsolatot!');}
  else{assert.ok(plain(markup).includes(candidateKind==='property'?'Ez az ingatlan nem tetszett neked.':'Ez a keresés nem tetszett neked.'));assert.equal(labels[1],'Vegyük fel a kapcsolatot!');assert.doesNotMatch(markup,/kérelmét 2 napja elutasítottad/);}
  ui.ui.openDetails();await settle();assert.ok(ui.document.getElementById('public-listing'));markup=ui.document.getElementById('app').innerHTML;choices=buttons(markup);labels=captions(markup);
  assert.equal(choices.length,2);assert.match(choices[0],/ disabled/);assert.match(choices[0],/aria-pressed="false"/);assert.doesNotMatch(choices[1],/ disabled|is-selected/);assert.match(choices[1],/data-change="reconsider"/);assert.match(markup,/decision-pass-caption is-disabled/);assert.equal(labels[0],status==='live'?'Elutasítottad':'Nem az igazi');assert.equal(labels[1],status==='live'?'Mégis elfogadom, vegyük fel a kapcsolatot!':'Vegyük fel a kapcsolatot!');
  assert.equal(writes,0,'Rendering discovery and its detail is read-only for decisions and credits');assert.equal(ui.ui.getModelState().credits,snapshot.credits);assert.equal(context.myDecision,'passed');
 }
});

test('paused active profiles show reactivation without requesting recommendations or feedback',async()=>{
 for(const kind of ['property','search']){
  const local=createModel({getItem:()=>null,setItem(){}}),initial=local.getState(),entity=initial[kind==='property'?'properties':'searches'][0];let current={...initial,active:{kind,id:entity.id},[kind==='property'?'properties':'searches']:initial[kind==='property'?'properties':'searches'].map(item=>item.id===entity.id?{...item,paused:true}:item)},reads=0,feedbackReads=0,writes=0;
  const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>current,recommendations:async()=>{reads++;return{active:current.active,items:[],stage:'empty'};},pendingFeedback:async()=>{feedbackReads++;return null;},setListingPaused:async(_kind,id,paused)=>{writes++;const field=kind==='property'?'properties':'searches';current={...current,[field]:current[field].map(item=>item.id===id?{...item,paused}:item)};return{kind,id,paused,pendingIncomingCount:0,rejectedIncomingCount:0,entity:current[field].find(item=>item.id===id)};}}});
  assert.equal(reads,0);assert.equal(feedbackReads,0);assert.match(t.document.getElementById('app').innerHTML,new RegExp(kind==='property'?'Az ingatlanod jelenleg szünetel':'A keresésed jelenleg szünetel'));assert.doesNotMatch(t.document.getElementById('app').innerHTML,/id="candidate"|data-action="like"/);
  await t.click({action:'listing-resume',kind,id:entity.id});assert.equal(writes,1);assert.equal(reads,1);assert.equal(current[kind==='property'?'properties':'searches'].find(item=>item.id===entity.id).paused,false);
 }
});
test('pausing and deleting warn about pending incoming requests and cancellation never changes the listing',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}});let current=local.getState(),writes=0,infoReads=0;const kind='search',entity=current.searches[0];
 const t=await setup({hosted:true,authenticated:true,hash:'#searches',apiOverrides:{getState:async()=>current,getListingPauseInfo:async()=>{infoReads++;return{kind,id:entity.id,paused:false,pendingIncomingCount:3};},setListingPaused:async(_kind,id,paused)=>{writes++;current={...current,searches:current.searches.map(item=>item.id===id?{...item,paused}:item)};return{kind,id,paused,rejectedIncomingCount:3,pendingIncomingCount:0,entity:current.searches.find(item=>item.id===id)};}}});
 assert.match(t.document.getElementById('app').innerHTML,/data-action="listing-pause"/);await t.click({action:'listing-pause',kind,id:entity.id});assert.match(t.document.getElementById('modal-root').innerHTML,/<h2>Megerősítés<\/h2>/);assert.match(t.document.getElementById('modal-root').innerHTML,/<div class="modal-actions listing-confirmation-actions">/);assert.match(t.document.getElementById('modal-root').innerHTML,/érkezett <strong>3<\/strong> kapcsolatfelvételi kérelem el lesz utasítva/);assert.equal(writes,0);
 await t.click({action:'close'});assert.equal(writes,0);await t.click({action:'delete',kind,id:entity.id});assert.match(t.document.getElementById('modal-root').innerHTML,/érkezett <strong>3<\/strong>/);assert.match(t.document.getElementById('modal-root').innerHTML,/<div class="modal-actions listing-confirmation-actions">/);await t.click({action:'close'});
 await t.click({action:'listing-pause',kind,id:entity.id});await t.click({action:'confirm-listing-pause',kind,id:entity.id});assert.equal(writes,1);assert.equal(infoReads,3);assert.match(t.document.getElementById('app').innerHTML,/data-action="listing-resume"/);
});
test('inactive incoming listings stay in a grey section with their title and without decision controls',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),item={...local.feed()[0],status:'inactive',paused:true,likedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),incomingDecisionId:'paused-incoming',myDecision:null,matchId:null};let decisions=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#incoming',apiOverrides:{getState:async()=>snapshot,incomingLikes:async()=>({active:snapshot.active,items:[item],total:1,offset:0,limit:50,hasMore:false}),decide:async()=>{decisions++;throw new Error('must not decide');}}});
 const html=t.document.getElementById('app').innerHTML;assert.match(html,/Inaktív hirdetések/);const section=html.slice(html.indexOf('incoming-inactive-section'));assert.match(section,/A hirdetés idő közben szüneteltetve lett\./);assert.match(section,/incoming-title-link/);assert.doesNotMatch(section,/data-action="incoming-like"|data-action="incoming-pass"/);await t.click({action:'incoming-like',kind:item.kind,id:item.id});assert.equal(decisions,0);
});
test('homepage creation actions omit free badges and emphasize finding matching buyers',async()=>{
 const t=await setup({hosted:true,hash:'#landing'}),html=t.document.getElementById('app').innerHTML;
 assert.match(html,/>Hirdetésfeladás<\/button>/);assert.match(html,/>Keresői hirdetés feladása<\/button>/);assert.doesNotMatch(html,/landing-free-label/);assert.match(html,/class="btn btn-dark landing-find-buyers-button"/);assert.doesNotMatch(html,/Én is ajánlok egy ingatlant|Én is ingatlant keresek/);assert.doesNotMatch(html,/<article class="landing-search-card[\s\S]*?Ilyen ingatlanom van/);
});

test('a paused recommendation receipt updates a stale owned profile without another account read',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState();let states=0,recommendations=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>{states++;return snapshot;},recommendations:async()=>{recommendations++;return{active:snapshot.active,items:[],stage:'paused'};}}});
 assert.equal(states,1);assert.equal(recommendations,1);assert.match(t.document.getElementById('app').innerHTML,/A keresésed jelenleg szünetel/);assert.equal(t.ui.getModelState().searches.find(item=>item.id===snapshot.active.id).paused,true);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/Még nincs a keresésed alapján/);
});
test('a stale pause rejection refreshes discovery once without replaying the submitted decision',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),candidate=local.feed()[0];let paused=false,states=0,recommendations=0,decisions=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async()=>{states++;return{...snapshot,searches:snapshot.searches.map(item=>item.id===snapshot.active.id?{...item,paused}:item)};},recommendations:async()=>{recommendations++;return{active:snapshot.active,items:[candidate],stage:'exact'};},decide:async()=>{decisions++;paused=true;throw Object.assign(new Error('A hirdetés jelenleg szünetel.'),{status:409,code:'LISTING_PAUSED'});}}});
 assert.ok(t.ui.getRecommendations().length);await t.click({action:'like'});assert.equal(decisions,1);assert.equal(states,2);assert.equal(recommendations,1,'A newly paused active profile does not make another feed request');assert.match(t.document.getElementById('app').innerHTML,/A keresésed jelenleg szünetel/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/id="candidate"/);await t.click({action:'like'});assert.equal(decisions,1,'The stale action is not retried against this or another card');
});

test('email reset is explicit, compares both passwords, preserves failed input and removes a consumed token',async()=>{
 const token='a'.repeat(64),calls=[];let fail=true;const t=await setup({hosted:true,hash:'#reset-password?token='+token,requestAccountEmailAction:async(mode,data)=>{calls.push({mode,data});if(fail)throw new Error('Ez a hivatkozás már nem érvényes.');return{reset:true};}});
 assert.equal(calls.length,0);const form=t.document.getElementById('email-action-form'),password=t.document.getElementById('email-action-password'),repeat=t.document.getElementById('email-action-repeat');password.value='abcdef';repeat.value='other1';await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(calls.length,0);assert.match(repeat.validationMessage,/nem egyezik/);
 repeat.value='abcdef';repeat.handlers.input({currentTarget:repeat});await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(calls.length,1);assert.equal(password.value,'abcdef');assert.equal(t.document.getElementById('email-action-form'),form);assert.match(t.document.getElementById('email-action-error').textContent,/nem érvényes/);
 fail=false;await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(calls.length,2);assert.equal(calls[0].mode,'reset-password');assert.equal(calls[0].data.token,token);assert.equal(calls[0].data.password,'abcdef');assert.equal(t.ctx.location.hash,'#reset-password');assert.match(t.document.getElementById('app').innerHTML,/Elmentettük az új jelszavadat/);assert.doesNotMatch(JSON.stringify([...t.regionStorage]),new RegExp(token));
 await t.ui.render();assert.match(t.document.getElementById('app').innerHTML,/Elmentettük az új jelszavadat/);assert.equal(calls.length,2);
});
test('email forgot and unsubscribe actions never submit on render or claim unavailable delivery',async()=>{
 const token='b'.repeat(80),draft=onboardingHelpers.createDraft('search',{title:'Megőrzött keresés'}),storage=new Map([[onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(draft)]]);let calls=0;
 const t=await setup({hosted:true,hash:'#forgot-password',regionStorage:storage,requestAccountEmailAction:async()=>{calls++;return{deliveryAvailable:false};}});assert.equal(calls,0);const form=t.document.getElementById('email-action-form');t.document.getElementById('email-action-address').value='unknown@example.test';await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(calls,1);assert.match(t.document.getElementById('app').innerHTML,/nincs bekapcsolva/);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/elküldjük/);assert.equal(storage.get(onboardingHelpers.DRAFT_STORAGE_KEY),JSON.stringify(draft));
 t.ctx.location.hash='#email-unsubscribe?token='+token;await t.ui.render();assert.equal(calls,1);assert.ok(t.document.getElementById('email-action-form'));assert.equal(storage.get(onboardingHelpers.DRAFT_STORAGE_KEY),JSON.stringify(draft));
});
test('email action results are fenced from a replaced route and session',async()=>{
 let finish;const t=await setup({hosted:true,hash:'#forgot-password',requestAccountEmailAction:async()=>new Promise(resolve=>finish=resolve)});const form=t.document.getElementById('email-action-form');t.document.getElementById('email-action-address').value='private@example.test';const task=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();t.ctx.location.hash='#login';await t.ui.render();const login=t.document.getElementById('hosted-auth-form');finish({deliveryAvailable:true});await task;assert.equal(t.document.getElementById('hosted-auth-form'),login);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/elküldjük a jelszó/);
});
async function pendingEmailNavigationFixture(options={}){
 const snapshot=createModel({getItem:()=>null,setItem(){}}).getState(),draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',{title:'Megerősítésre váró telek',type:'Telek',images:['pending-local-photo'],photoCapacity:11})),draftRaw=JSON.stringify(draft),guardRaw=JSON.stringify({version:1,accountId:snapshot.user.id,draft:draftRaw,entryId:null,expiresAt:Date.now()+25*60000}),config={baseUrl:'https://test.example/api',token:'pending-account-token',verificationRequired:true,pendingUser:{id:snapshot.user.id,email:'registered@example.test'},deliveryAvailable:true},configRaw=JSON.stringify(config),storage=new Map([[onboardingHelpers.DRAFT_STORAGE_KEY,draftRaw],['otthonra.api',configRaw]]),session=new Map([['otthonra.email-code-draft.v1',guardRaw]]),calls={state:0,saves:0,terms:0,uploads:0,attaches:0,wallet:0,checkout:0,context:0,connection:0};
 const t=await setup({hosted:true,authenticated:true,hash:'#verify-email',...options,regionStorage:storage,sessionStorage:session,prepareStoredPropertyPhotoTerms:async()=>{calls.terms++;return{photoCapacity:11,photoPurchaseCredits:1};},prepareStoredPropertyPhotos:async()=>{calls.uploads++;return{images:[],photoCapacity:11};},getListingContext:async()=>{calls.context++;return null;},apiOverrides:{...config,getState:async()=>{calls.state++;return snapshot;},saveEntity:async()=>{calls.saves++;return{id:'must-not-be-created'};},attachPropertyPhotos:async()=>{calls.attaches++;},payPhotoPurchaseCredits:async()=>{calls.wallet++;},checkoutPhotoPurchase:async()=>{calls.checkout++;},getListingConnection:async()=>{calls.connection++;return null;},...options.apiOverrides}});
 const assertUntouched=()=>{assert.deepEqual(calls,{state:0,saves:0,terms:0,uploads:0,attaches:0,wallet:0,checkout:0,context:0,connection:0});assert.equal(storage.get(onboardingHelpers.DRAFT_STORAGE_KEY),draftRaw,'Public navigation preserves the unsaved draft');assert.equal(storage.get('otthonra.api'),configRaw,'Public navigation preserves the account token');assert.equal(session.get('otthonra.email-code-draft.v1'),guardRaw,'Leaving confirmation preserves its account-bound draft guard');};
 return{t,calls,snapshot,assertUntouched};
}
test('pending email verification permits public home and resume events without private reads or draft side effects',async context=>{
 for(const entry of ['#verify-email','','#landing'])await context.test(entry||'bare root',async()=>{
  const {t,assertUntouched}=await pendingEmailNavigationFixture({hash:entry});
  if(entry==='#verify-email'){assert.ok(t.document.getElementById('email-verification-form'));await t.click({action:'landing'});}
  const publicHash=entry===''?'':'#landing';assert.equal(t.ctx.location.hash,publicHash);assert.ok(t.document.getElementById('landing-location-input'));assert.equal(t.document.getElementById('email-verification-form'),null);
  const header=t.document.getElementById('app').innerHTML.match(/<nav id="landing-session-nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1];assert.ok(header);assert.match(header,/landing-login/);assert.doesNotMatch(header,/landing-session-avatar|landing-discover|workspace-credit/);assertUntouched();
  const query=t.document.getElementById('landing-location-input');query.value='Még gépelem a települést';
  for(const type of ['focus','pageshow']){await t.windowEvents[type]({type});await settle();assert.equal(t.ctx.location.hash,publicHash);assert.equal(t.document.getElementById('landing-location-input'),query,'Resuming the tab keeps the public search field mounted');assert.equal(query.value,'Még gépelem a települést');assert.equal(t.document.getElementById('email-verification-form'),null);assertUntouched();}
  await t.ui.render();assert.equal(t.ctx.location.hash,publicHash);assertUntouched();
  await t.click({page:'discover'});assert.equal(t.ctx.location.hash,'#verify-email');assert.ok(t.document.getElementById('email-verification-form'));assert.equal(t.document.getElementById('sidebar'),null);assertUntouched();
 });
});
test('pending email accounts can open login and keep typed credentials when the tab resumes',async()=>{
 const {t,assertUntouched}=await pendingEmailNavigationFixture();await t.click({action:'landing'});await t.click({action:'auth-mode',mode:'login'});assert.equal(t.ctx.location.hash,'#login');
 const form=t.document.getElementById('hosted-auth-form'),email=t.document.getElementById('f-email'),password=t.document.getElementById('f-password');assert.ok(form);email.value='another-account@example.test';password.value='still-typing-password';
 for(const type of ['focus','pageshow']){await t.windowEvents[type]({type});await settle();assert.equal(t.ctx.location.hash,'#login');assert.equal(t.document.getElementById('hosted-auth-form'),form);assert.equal(t.document.getElementById('f-email'),email);assert.equal(email.value,'another-account@example.test');assert.equal(password.value,'still-typing-password');assert.equal(t.document.getElementById('email-verification-form'),null);assertUntouched();}
});
test('pending email confirmation cannot apply retired verify status or clipboard results after leaving for home',async context=>{
 for(const operation of ['verify','status','paste'])await context.test(operation,async()=>{
  let release,invocations=0;const deferred=new Promise(resolve=>{release=resolve;}),apiOverrides=operation==='verify'?{verifyEmailCode:async function(){invocations++;await deferred;this.verificationRequired=false;this.pendingUser=null;return{verified:true,model:this,user:{id:this.userId}};}}:operation==='status'?{pendingUser:null,deliveryAvailable:false,getEmailVerificationStatus:async()=>{invocations++;return await deferred;}}:{};
  const {t,snapshot,assertUntouched}=await pendingEmailNavigationFixture({apiOverrides});let pending;
  const input=t.document.getElementById('email-verification-code');assert.ok(input);input.value=operation==='verify'?'123456':'';
  if(operation==='verify'){const form=t.document.getElementById('email-verification-form');pending=form.handlers.submit({preventDefault(){},currentTarget:form});}
  else if(operation==='paste'){t.ctx.navigator={clipboard:{readText:async()=>{invocations++;return await deferred;}}};pending=t.click({action:'email-code-paste'});}
  await settle();assert.equal(invocations,1);await t.click({action:'landing'});assert.equal(t.ctx.location.hash,'#landing');assert.ok(t.document.getElementById('landing-location-input'));assertUntouched();
  release(operation==='status'?{email:snapshot.user.email,emailVerified:true,verificationRequired:false,deliveryAvailable:true}:'123 456');await pending;await settle();
  assert.equal(t.ctx.location.hash,'#landing');assert.ok(t.document.getElementById('landing-location-input'));assert.equal(t.document.getElementById('email-verification-form'),null);assertUntouched();if(operation==='paste')assert.equal(input.value,'','A retired code field is not populated or focused by a late clipboard response');
 });
});
test('pending email accounts read public listing details without loading authenticated listing context',async()=>{
 const key=createModel({getItem:()=>null,setItem(){}}).feed().find(item=>item.id==='p1').publicListingKey,detail={...feedbackPublicProperty(key),key};let publicReads=0;
 const {t,assertUntouched}=await pendingEmailNavigationFixture({hash:'#listing/property/'+key,fetchPublicListing:async(kind,requested)=>{publicReads++;assert.equal(kind,'property');assert.equal(requested,key);return detail;}});
 assert.equal(publicReads,1);assert.equal(t.ctx.location.hash,'#listing/property/'+key);assert.match(t.document.getElementById('app').innerHTML,/Nyilvános otthon/);assert.equal(t.document.getElementById('email-verification-form'),null);assert.equal(t.document.getElementById('sidebar'),null);assertUntouched();
});
test('email code blocks private reads until an explicit valid code and paste is gesture-only',async()=>{
 let reads=0,codes=0,pastes=0;const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState();
 const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{verificationRequired:true,pendingUser:{id:snapshot.user.id,email:snapshot.user.email},deliveryAvailable:true,getState:async()=>{reads++;return snapshot;},verifyEmailCode:async function(code){codes++;if(code!=='123456')throw new Error('A kód hibás vagy lejárt.');this.verificationRequired=false;this.pendingUser=null;return{verified:true,model:this,user:snapshot.user};}}});
 assert.equal(reads,0);assert.equal(codes,0);assert.equal(t.ctx.location.hash,'#verify-email');const form=t.document.getElementById('email-verification-form'),input=t.document.getElementById('email-verification-code');t.ctx.navigator={clipboard:{readText:async()=>{pastes++;return'123 456';}}};assert.equal(pastes,0);await t.click({action:'email-code-paste'});assert.equal(pastes,1);assert.equal(input.value,'123456');assert.equal(codes,0);
 input.value='654321';await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(reads,0);assert.equal(codes,1);assert.equal(input.value,'654321');assert.match(t.document.getElementById('email-code-error').textContent,/hibás vagy lejárt/);input.value='123456';await form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(codes,2);assert.equal(reads,1);assert.equal(t.ctx.location.hash,'#discover');
});
test('email settings cache preserves false preferences, typed profile data and later checkbox edits',async()=>{
 const preferences={contactRequests:true,matches:false,messages:false,accountActivity:false},settings={email:'test@example.test',emailVerified:false,deliveryAvailable:false,preferences};let load,finish,gets=0,writes=[];
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',apiOverrides:{getEmailSettings:async()=>{gets++;return new Promise(resolve=>load=resolve);},updateEmailSettings:async value=>{writes.push(value);return new Promise(resolve=>finish=resolve);}}});await settle();assert.equal(gets,1);const profile=t.document.getElementById('profile-form'),name=t.document.getElementById('f-name');name.value='Közben szerkesztett';load(settings);await settle();assert.equal(t.document.getElementById('profile-form'),profile);assert.equal(name.value,'Közben szerkesztett');let form=t.document.getElementById('email-preferences-form');assert.ok(form);assert.equal(form.querySelector('[data-email-preference="messages"]').checked,false);assert.equal(form.querySelector('[data-email-preference="matches"]').checked,false);assert.match(t.document.getElementById('app').innerHTML,/nincs bekapcsolva/);
 form.querySelector('[data-email-preference="messages"]').checked=true;form.handlers.change({currentTarget:form});const save=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(writes[0].messages,true);form.querySelector('[data-email-preference="matches"]').checked=true;form.handlers.change({currentTarget:form});finish({...settings,preferences:writes[0]});await save;assert.equal(form.querySelector('[data-email-preference="matches"]').checked,true);await t.ui.render();await settle();assert.equal(gets,1);form=t.document.getElementById('email-preferences-form');assert.equal(form.querySelector('[data-email-preference="messages"]').checked,true);assert.equal(form.querySelector('[data-email-preference="matches"]').checked,true);
});

test('email OTP cannot save a replacement draft edited during code verification',async()=>{
 const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),original=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Eredeti piszkozat',type:'Lakás'})),guard={version:1,accountId:snapshot.user.id,draft:JSON.stringify(original),entryId:null,expiresAt:Date.now()+25*60000},storage=new Map([[onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(original)]]);let finish,reads=0,writes=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#verify-email',regionStorage:storage,sessionStorage:new Map([['otthonra.email-code-draft.v1',JSON.stringify(guard)]]),apiOverrides:{verificationRequired:true,pendingUser:{id:snapshot.user.id,email:snapshot.user.email},deliveryAvailable:true,getState:async()=>{reads++;return snapshot;},saveEntity:async()=>{writes++;},verifyEmailCode:async function(){await new Promise(resolve=>finish=resolve);this.verificationRequired=false;return{verified:true,model:this,user:snapshot.user};}}});
 const form=t.document.getElementById('email-verification-form');t.document.getElementById('email-verification-code').value='123456';const confirming=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();const replacement=onboardingHelpers.updateDraft(original,{phase:'editing',data:{...original.data,title:'Másik lapon módosult'}});t.ctx.saveDraft(replacement);finish();await confirming;assert.equal(reads,0);assert.equal(writes,0);assert.equal(t.ctx.location.hash,'#login');assert.equal(JSON.parse(storage.get(onboardingHelpers.DRAFT_STORAGE_KEY)).data.title,'Másik lapon módosult');
});
test('email public action ignores a result after the authentication session changed',async()=>{
 let finish;const t=await setup({hosted:true,hash:'#forgot-password',requestAccountEmailAction:async()=>new Promise(resolve=>finish=resolve)});const old=t.document.getElementById('email-action-form');t.document.getElementById('email-action-address').value='private@example.test';const pending=old.handlers.submit({preventDefault(){},currentTarget:old});await settle();t.regionStorage.set('otthonra.api','different-account-session');await t.ui.render();const current=t.document.getElementById('email-action-form');finish({deliveryAvailable:true});await pending;assert.notEqual(current,old);assert.equal(t.document.getElementById('email-action-form'),current);assert.doesNotMatch(t.document.getElementById('app').innerHTML,/elküldjük a jelszó/);
});
test('email verification-required decisions keep the draft and stop private reads behind the code screen',async()=>{
 let reads=0,calls=0;const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState(),candidate=local.feed()[0];const t=await setup({hosted:true,authenticated:true,apiOverrides:{getState:async()=>{reads++;return snapshot;},recommendations:async()=>({active:snapshot.active,items:[candidate],stage:'exact'}),decide:async function(){calls++;this.verificationRequired=true;this.pendingUser={id:snapshot.user.id,email:snapshot.user.email};this.deliveryAvailable=true;throw Object.assign(new Error('Erősítsd meg az email-címedet.'),{code:'EMAIL_VERIFICATION_REQUIRED',status:403});}}});await t.click({action:'like'});assert.equal(calls,1);assert.equal(reads,1);assert.equal(t.ctx.location.hash,'#verify-email');assert.ok(t.document.getElementById('email-verification-form'));assert.equal(t.document.getElementById('candidate'),null);await t.ui.render();assert.equal(reads,1);
});

test('email legacy private403 recovery reads only verification metadata before showing the code screen',async()=>{
 let reads=0,statusReads=0;const local=createModel({getItem:()=>null,setItem(){}}),snapshot=local.getState();const t=await setup({hosted:true,authenticated:true,hash:'#discover',apiOverrides:{getState:async function(){reads++;this.verificationRequired=true;throw Object.assign(new Error('Erősítsd meg az email-címedet.'),{code:'EMAIL_VERIFICATION_REQUIRED',status:403});},getEmailVerificationStatus:async()=>{statusReads++;return{email:snapshot.user.email,emailVerified:false,verificationRequired:true,deliveryAvailable:true};}}});await settle();assert.equal(reads,1);assert.equal(statusReads,1);assert.equal(t.ctx.location.hash,'#verify-email');assert.ok(t.document.getElementById('email-verification-form'));assert.equal(t.document.getElementById('sidebar'),null);await t.ui.render();assert.equal(reads,1);assert.equal(statusReads,1);
});

test('email profile change opens the code screen after the authenticated config becomes pending',async()=>{
 const snapshot=createModel({getItem:()=>null,setItem(){}}).getState(),config={baseUrl:'https://test.example/api',token:'profile-owner-token'},storage=new Map([['otthonra.api',JSON.stringify(config)]]);let reads=0,writes=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#settings',regionStorage:storage,apiOverrides:{...config,deliveryAvailable:true,getState:async()=>{reads++;return snapshot;},getEmailSettings:async()=>({email:snapshot.user.email,emailVerified:true,deliveryAvailable:true,preferences:{contactRequests:true,matches:true,messages:true,accountActivity:true}}),updateProfile:async function(data){writes++;const user={...snapshot.user,...data,emailVerified:false};this.verificationRequired=true;this.pendingUser={id:user.id,email:user.email};storage.set('otthonra.api',JSON.stringify({...config,verificationRequired:true,pendingUser:this.pendingUser,deliveryAvailable:true}));return user;}}});
 const form=t.document.getElementById('profile-form');form.values={firstName:'Új',lastName:'Tulajdonos',email:'changed@example.test',phone:'+36301234567'};const before=reads;form.handlers.submit({preventDefault(){},currentTarget:form});await settle();
 assert.equal(writes,1);assert.equal(JSON.parse(storage.get('otthonra.api')).verificationRequired,true);assert.equal(t.ctx.location.hash,'#verify-email');assert.ok(t.document.getElementById('email-verification-form'));assert.match(t.document.getElementById('app').innerHTML,/changed@example.test/);assert.equal(t.ui.getModelState(),null);assert.equal(reads,before,'Email confirmation begins without rereading the now-private workspace');await t.ui.render();assert.equal(reads,before);
});

test('email profile change receipts cannot redirect a newer route or account to the code screen',async context=>{
 for(const fence of ['route','session','account'])await context.test(fence,async()=>{
  const snapshot=createModel({getItem:()=>null,setItem(){}}).getState(),config={baseUrl:'https://test.example/api',token:'original-profile-token'},storage=new Map([['otthonra.api',JSON.stringify(config)]]);let finish;
  const settings={email:snapshot.user.email,emailVerified:true,deliveryAvailable:true,preferences:{contactRequests:true,matches:true,messages:true,accountActivity:true}};
  const t=await setup({hosted:true,authenticated:true,hash:'#settings',regionStorage:storage,apiOverrides:{...config,deliveryAvailable:true,getState:async()=>snapshot,getEmailSettings:async()=>settings,updateProfile:async function(data){await new Promise(resolve=>finish=resolve);this.verificationRequired=true;this.pendingUser={id:snapshot.user.id,email:data.email};if(fence==='route')storage.set('otthonra.api',JSON.stringify({...config,verificationRequired:true,pendingUser:this.pendingUser,deliveryAvailable:true}));return{...snapshot.user,...data,emailVerified:false};}}});
  const form=t.document.getElementById('profile-form');form.values={firstName:'Régi',lastName:'Tulajdonos',email:'old-change@example.test',phone:'+36301234567'};form.handlers.submit({preventDefault(){},currentTarget:form});await settle();assert.equal(typeof finish,'function');
  if(fence==='route')await t.click({page:'properties'});
  else{storage.set('otthonra.api',JSON.stringify({...config,token:'new-account-token'}));if(fence==='account'){const other={...t.model,token:'new-account-token',verificationRequired:false,pendingUser:null,getState:async()=>({...snapshot,user:{...snapshot.user,id:'different-owner',email:'different@example.test'}}),getEmailSettings:async()=>({...settings,email:'different@example.test'})};t.ctx.getModel=()=>other;await t.windowEvents.storage({type:'storage',key:'otthonra.api'});await settle();}}
  const route=t.ctx.location.hash,html=t.document.getElementById('app').innerHTML;finish();await settle();assert.equal(t.ctx.location.hash,route);assert.equal(t.document.getElementById('app').innerHTML,html);assert.equal(t.document.getElementById('email-verification-form'),null,'A retired owner cannot replace the current page with its confirmation screen');
 });
});


// Prepared verification-link / return-clipboard / email-action cases. Not executed during draft preparation.
test('email verification links scrub their token before render and wait for an explicit app confirmation',async()=>{
 const token='z'.repeat(64),snapshot=createModel().getState(),config={baseUrl:'https://test.example',token:'pending-session',verificationRequired:true,pendingUser:{id:snapshot.user.id,email:snapshot.user.email},deliveryAvailable:true},raw=JSON.stringify(config),storage=new Map([['otthonra.api',raw],['otthonra.auth.attempt','login-one']]);let confirmations=0,reads=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#verify-email?token='+token,regionStorage:storage,apiOverrides:{...config,userId:snapshot.user.id,getState:async()=>{reads++;return snapshot;},verifyEmailLink:async supplied=>{confirmations++;assert.equal(supplied,token);throw new Error('Ez a hivatkozás érvénytelen vagy lejárt. Kérj újat.');}}});
 assert.equal(t.ctx.location.hash,'#verify-email');assert.ok(t.document.getElementById('email-verification-link-form'));assert.equal(t.document.getElementById('email-verification-form'),null);assert.equal(confirmations,0);assert.equal(reads,0);assert.doesNotMatch(t.document.getElementById('app').innerHTML,new RegExp(token));assert.ok([...storage.values()].every(value=>!String(value).includes(token)));
 const form=t.document.getElementById('email-verification-link-form');await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(confirmations,1);assert.equal(reads,0);assert.equal(storage.get('otthonra.api'),raw);assert.match(t.document.getElementById('email-code-error').textContent,/érvénytelen vagy lejárt/);
});
test('same-browser verification uses the authenticated shared draft handoff once and retires the original tab',async()=>{
 const snapshot=createModel().getState(),pending={baseUrl:'https://test.example',token:'pending-session',verificationRequired:true,pendingUser:{id:snapshot.user.id,email:snapshot.user.email},deliveryAvailable:true},draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('search',{title:'Eredeti újlapos keresés',type:'Lakás',maxPrice:70})),storage=new Map([['otthonra.api',JSON.stringify(pending)],['otthonra.auth.attempt','login-one'],[onboardingHelpers.DRAFT_STORAGE_KEY,JSON.stringify(draft)]]);let saves=0,confirmations=0;
 const original=await setup({hosted:true,hash:'#login',regionStorage:storage,apiOverrides:{...pending,userId:snapshot.user.id,getState:async()=>snapshot,saveEntity:async()=>{throw new Error('The original tab must retire');}}}),login=original.document.getElementById('hosted-auth-form');login.values=hostedCredentials;await login.handlers.submit({preventDefault(){},currentTarget:login});assert.ok(original.document.getElementById('email-verification-form'));
 const handoff=JSON.parse(storage.get('otthonra.email-code-draft.v1'));assert.equal(handoff.version,2);assert.equal(handoff.authNonce,'login-one');assert.equal(handoff.draft,JSON.stringify(draft));assert.equal(handoff.accountId,snapshot.user.id);assert.equal(handoff.email,undefined);
 let newer;newer=await setup({hosted:true,authenticated:true,hash:'#verify-email?token='+'n'.repeat(64),regionStorage:storage,sessionStorage:new Map(),apiOverrides:{...pending,userId:snapshot.user.id,getState:async()=>snapshot,verifyEmailLink:async()=>{confirmations++;newer.model.verificationRequired=false;newer.model.pendingUser=null;newer.model.token='full-session';storage.set('otthonra.api',JSON.stringify({baseUrl:pending.baseUrl,token:'full-session'}));return{verified:true,model:newer.model,user:snapshot.user};},saveEntity:async(_kind,data)=>{saves++;return{...data,id:'new-search',ownerId:snapshot.user.id};}}});
 assert.equal(saves,0);assert.equal(confirmations,0);const confirm=newer.document.getElementById('email-verification-link-form');await confirm.handlers.submit({preventDefault(){},currentTarget:confirm});assert.equal(confirmations,1);assert.equal(saves,1);assert.equal(storage.has(onboardingHelpers.DRAFT_STORAGE_KEY),false);assert.ok(JSON.parse(storage.get('otthonra.email-code-draft.v1')).claimed);
 original.model.verificationRequired=false;original.model.pendingUser=null;original.model.token='full-session';await original.windowEvents.storage({type:'storage',key:'otthonra.api'});await original.windowEvents.focus({type:'focus'});await settle();assert.equal(saves,1);assert.equal(original.document.getElementById('email-verification-form'),null);
});
test('verification never auto-saves a property whose local photo revision changed while the link was pending',async()=>{
 const snapshot=createModel().getState(),pending={baseUrl:'https://test.example',token:'pending-session',verificationRequired:true,pendingUser:{id:snapshot.user.id,email:snapshot.user.email},deliveryAvailable:true},draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',{title:'Fényképes eredeti',type:'Telek',price:30,area:600})),raw=JSON.stringify(draft),photo={scopeId:draft.id,ownerKey:null,revision:1,updatedAt:Date.now(),photoIds:['photo-one'],photoCapacity:10,basePhotoCapacity:10,consentedCapacity:10,consentedCredits:0},guard={version:2,id:'handoff-photo-revision',accountId:snapshot.user.id,baseUrl:pending.baseUrl,authNonce:'login-one',draft:raw,photos:JSON.stringify(photo),entryId:null,entry:null,notification:null,paused:false,expiresAt:Date.now()+25*60000,claimed:null},storage=new Map([['otthonra.api',JSON.stringify(pending)],['otthonra.auth.attempt','login-one'],[onboardingHelpers.DRAFT_STORAGE_KEY,raw],['otthonra.email-code-draft.v1',JSON.stringify(guard)]]);let finish,saves=0,uploads=0;
 let t;t=await setup({hosted:true,authenticated:true,hash:'#verify-email?token='+'p'.repeat(64),regionStorage:storage,inspectPropertyPhotoDraft:async()=>structuredClone(photo),apiOverrides:{...pending,userId:snapshot.user.id,getState:async()=>snapshot,verifyEmailLink:async()=>{await new Promise(resolve=>finish=resolve);t.model.verificationRequired=false;t.model.pendingUser=null;storage.set('otthonra.api',JSON.stringify({baseUrl:pending.baseUrl,token:'full-session'}));return{verified:true,model:t.model,user:snapshot.user};},saveEntity:async()=>{saves++;},uploadPropertyPhoto:async()=>{uploads++;}}});
 const form=t.document.getElementById('email-verification-link-form'),submission=form.handlers.submit({preventDefault(){},currentTarget:form});await settle();photo.revision++;photo.photoIds.reverse();finish();await submission;assert.equal(saves,0);assert.equal(uploads,0);assert.equal(storage.get(onboardingHelpers.DRAFT_STORAGE_KEY),raw);assert.equal(t.ctx.location.hash,'#login');
});
test('automatic clipboard fill runs only after a focused visible return with already granted permission and never submits',async()=>{
 for(const state of ['granted','prompt','denied']){
  const snapshot=createModel().getState();let queries=0,reads=0,submissions=0;const t=await setup({hosted:true,authenticated:true,hash:'#verify-email',apiOverrides:{verificationRequired:true,pendingUser:{id:snapshot.user.id,email:snapshot.user.email},deliveryAvailable:true,verifyEmailCode:async()=>{submissions++;}}});t.document.visibilityState='visible';t.document.hasFocus=()=>true;t.ctx.navigator={permissions:{query:async descriptor=>{queries++;assert.equal(descriptor.name,'clipboard-read');return{state};}},clipboard:{readText:async()=>{reads++;return' 123\n456 ';}}};
  const input=t.document.getElementById('email-verification-code');await t.windowEvents.focus({type:'focus'});await settle();assert.equal(queries,0,'Rendering/focus without leaving does not inspect the clipboard');await t.windowEvents.blur({type:'blur'});await t.windowEvents.focus({type:'focus'});await settle();assert.equal(queries,1);assert.equal(reads,state==='granted'?1:0);assert.equal(input.value,state==='granted'?'123456':'');assert.equal(submissions,0);assert.notEqual(t.document.activeElement,input,'Automatic filling does not open a mobile keyboard');await t.windowEvents.focus({type:'focus'});await settle();assert.equal(queries,1,'One return does not create permission/read loops');
 }
});
test('return clipboard results cannot overwrite typed text, populate a hidden view, or accept surrounding text',async()=>{
 const snapshot=createModel().getState();let finish,reads=0;const t=await setup({hosted:true,authenticated:true,hash:'#verify-email',apiOverrides:{verificationRequired:true,pendingUser:{id:snapshot.user.id,email:snapshot.user.email},deliveryAvailable:true}});t.document.visibilityState='visible';t.document.hasFocus=()=>true;t.ctx.navigator={permissions:{query:async()=>({state:'granted'})},clipboard:{readText:async()=>{reads++;return await new Promise(resolve=>finish=resolve);}}};const input=t.document.getElementById('email-verification-code');
 await t.windowEvents.blur({type:'blur'});await t.windowEvents.focus({type:'focus'});await settle();assert.equal(reads,1);input.value='654321';finish('123456');await settle();assert.equal(input.value,'654321');input.value='';t.document.visibilityState='hidden';await t.windowEvents.blur({type:'blur'});await t.windowEvents.focus({type:'focus'});await settle();assert.equal(reads,1);t.document.visibilityState='visible';t.ctx.navigator.clipboard.readText=async()=>{reads++;return'Your code is 123456';};await t.windowEvents.focus({type:'focus'});await settle();assert.equal(input.value,'');
});
test('email accept/reject links open a confirmation, then refresh and submit only the exact pending source',async()=>{
 for(const action of ['accept','reject'])for(const expired of [false,true]){
  const id='a2345678-9abc-4def-8123-456789abcdef',raw=incomingFixture(),store=createModel({getItem:()=>JSON.stringify(raw),setItem(){}}),decisions=[];store.activate('search','own-s2');const item=store.incomingLikes().items.find(item=>item.id==='p4');store.activate('search','own-s1');let reads=0;const notice=activityNotice(id,'incoming_like',{page:'incoming',entityKind:'search',entityId:'own-s2',propertyId:'p4',searchRequestId:'own-s2'});
  const t=await setup({hosted:true,authenticated:true,hash:'#notifications?notification='+id+'&action='+action,initialRaw:raw,apiOverrides:{userId:'me',getState:async()=>store.getState(),notifications:async()=>({items:[],total:0,offset:0,limit:50,hasMore:false}),getNotificationContext:async()=>({notification:notice,available:true,target:notice.target,canActivate:true,item:{...item,isExpired:++reads>1&&expired}}),markNotificationRead:async()=>({...notice,readAt:new Date().toISOString(),unreadCount:0}),activate:async(kind,profileId)=>store.activate(kind,profileId),incomingLikes:async()=>({items:[],total:60,offset:0,limit:50,hasMore:true,active:store.getState().active}),decide:async(item,liked,options)=>{decisions.push({item,liked,options});return null;}}});
  assert.ok(t.document.getElementById('notification-email-confirm-title'));assert.equal(decisions.length,0);assert.equal(reads,1);await t.click({action:'email-notification-confirm'});assert.equal(reads,2);assert.equal(decisions.length,expired?0:1);if(!expired){assert.equal(decisions[0].liked,action==='accept');assert.equal(decisions[0].options.expectedIncomingDecisionId,item.incomingDecisionId);assert.equal(decisions[0].item.id,item.id);}
 }
});

test('verification without an available Web Lock keeps the full session and original local draft without claiming or transferring return intents',async()=>{
 for(const unavailable of [false,true]){
  const snapshot=createModel().getState(),pending={baseUrl:'https://test.example',token:'pending-session',verificationRequired:true,pendingUser:{id:snapshot.user.id,email:snapshot.user.email},deliveryAvailable:true},draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',{title:'Zár nélkül megőrzött eredeti',type:'Telek',price:30,area:600})),raw=JSON.stringify(draft),photos={scopeId:draft.id,ownerKey:null,revision:3,updatedAt:Date.now(),photoIds:['original-local-photo'],photoCapacity:11,basePhotoCapacity:10,consentedCapacity:11,consentedCredits:1},photoRaw=JSON.stringify(photos),notification=emailNotificationEntry.createEmailNotificationIntent('c2345678-9abc-4def-8123-456789abcdef'),entry=listingEntryHelpers.createListingEntryIntent('search','search-'+'b'.repeat(64),'property'),guard={version:2,id:'unsupported-lock-handoff',accountId:snapshot.user.id,baseUrl:pending.baseUrl,authNonce:'login-one',draft:raw,photos:photoRaw,entryId:entry.id,entry,notification,paused:true,expiresAt:Date.now()+25*60000,claimed:null},guardRaw=JSON.stringify(guard),storage=new Map([['otthonra.api',JSON.stringify(pending)],['otthonra.auth.attempt','login-one'],[onboardingHelpers.DRAFT_STORAGE_KEY,raw],['otthonra.email-code-draft.v1',guardRaw]]),tab=new Map(),calls=[];let confirmations=0,t;
  t=await setup({hosted:true,authenticated:true,hash:'#verify-email?token='+'w'.repeat(64),regionStorage:storage,sessionStorage:tab,navigator:unavailable?{locks:{request:async()=>{throw new Error('Browser lock unavailable');}}}:{},inspectPropertyPhotoDraft:async()=>structuredClone(photos),apiOverrides:{...pending,userId:snapshot.user.id,getState:async()=>{calls.push('private-state');return snapshot;},getNotificationContext:async()=>{calls.push('notification');},activate:async()=>{calls.push('activate');},saveEntity:async()=>{calls.push('create');},uploadPropertyPhoto:async()=>{calls.push('upload');},payPhotoPurchaseCredits:async()=>{calls.push('pay');},verifyEmailLink:async()=>{confirmations++;t.model.verificationRequired=false;t.model.pendingUser=null;t.model.token='full-session';storage.set('otthonra.api',JSON.stringify({baseUrl:pending.baseUrl,token:'full-session'}));return{verified:true,model:t.model,user:snapshot.user};}}});
  const form=t.document.getElementById('email-verification-link-form');await form.handlers.submit({preventDefault(){},currentTarget:form});assert.equal(confirmations,1);assert.equal(t.model.verificationRequired,false);assert.equal(JSON.parse(storage.get('otthonra.api')).token,'full-session');assert.equal(storage.get(onboardingHelpers.DRAFT_STORAGE_KEY),raw);assert.equal(JSON.stringify(photos),photoRaw);assert.equal(storage.get('otthonra.email-code-draft.v1'),guardRaw,'No non-atomic shared claim is written');assert.equal(tab.has(emailNotificationEntry.EMAIL_NOTIFICATION_ENTRY_KEY),false);assert.equal(tab.has(listingEntryHelpers.LISTING_ENTRY_STORAGE_KEY),false);assert.deepEqual(calls,[]);assert.equal(t.ctx.location.hash,'#login');assert.match(t.document.getElementById('app').innerHTML,/piszkozat megmaradt/);
 }
});

test('anonymous provider rejection blocks location Next and later topic jumps before registration or saving',async()=>{
 let checks=0;const failure=Object.assign(new Error('A megadott cím nem azonosítható pontosan. Ellenőrizd az utcát és a házszámot.'),{code:'PROPERTY_ADDRESS_INVALID',status:400});
 const t=await setup({hosted:true,hash:'#onboarding',validatePublicPropertyAddress:async input=>{checks++;assert.equal(input.houseNumber,'5');assert.ok(input.creationRequestId);throw failure;}});
 t.ui.openEditor('property');await chooseEditorType(t,'Lakás');await chooseLocation(t,'city:Debrecen');setEditorValues(t,{street:testStreetName(t),houseNumber:'5'});
 for(const action of ['editor-next','editor-step-button-5']){await editorAction(t,action);assert.equal(editorStep(t),1);const note=t.document.getElementById('property-address-status');assert.equal(note.hidden,false);assert.equal(note.classList.contains('is-error'),true);assert.equal(note.getAttribute('role'),'alert');assert.match(note.textContent,/nem azonosítható/);}
 assert.equal(checks,2);assert.equal(t.connected.length,0);assert.equal(t.document.getElementById('hosted-auth-form'),null);assert.equal(storedOnboarding(t).phase,'editing');assert.equal(storedOnboarding(t).data.houseNumber,'5');
});

test('registration resumes expired and legacy postal drafts through address preflight and returns rejected addresses to location without a create',async context=>{
 for(const expired of [false,true])await context.test(expired?'expired evidence':'legacy missing evidence',async()=>{
  const data={title:'Regisztrációig megőrzött otthon',type:'Lakás',locationId:'city:Debrecen',street:testStreetName(),houseNumber:'5',price:'65',area:'60',rooms:2,wholeRooms:2,halfRooms:0,condition:'Jó',floor:1,buildingFloors:3,...(expired?{addressValidation:'expired-proof',addressValidationExpiresAt:'2020-01-01T00:00:00.000Z'}:{})},draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',data)),before=structuredClone(draft.data);let checks=0,writes=0;
  const t=await setup({hosted:true,hash:'#register',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:(...args)=>ApiModel.prototype.saveEntity.apply({validatePropertyAddress:async input=>{checks++;assert.equal(input.creationRequestId,draft.creationRequestId);assert.equal(input.houseNumber,'5');throw Object.assign(new Error('A megadott cím nem azonosítható pontosan.'),{code:'PROPERTY_ADDRESS_INVALID',status:400});},call:async()=>{writes++;throw new Error('Rejected addresses cannot create a property');}},args)}});
  await submitHostedAuth(t,{...hostedCredentials,firstName:'Anna',lastName:'Teszt',phone:'+36305550191',accountType:'private'});await settle();
  assert.equal(checks,1,t.document.getElementById('auth-error')?.textContent||t.document.getElementById('onboarding-save-error')?.textContent||'Address preflight did not run');assert.equal(writes,0);assert.equal(t.ctx.location.hash,'#onboarding');assert.equal(editorStep(t),1);assert.equal(t.document.getElementById('onboarding-save-error'),null);const note=t.document.getElementById('property-address-status');assert.match(note.textContent,/nem azonosítható/);assert.equal(note.classList.contains('is-error'),true);
  const retained=storedOnboarding(t);assert.equal(retained.id,draft.id);assert.equal(retained.creationRequestId,draft.creationRequestId);assert.equal(retained.phase,'editing');assert.equal(retained.data.houseNumber,before.houseNumber);assert.equal(retained.data.street,before.street);assert.equal(retained.data.addressValidation,undefined);
 });
});

test('a refreshed postal proof is checkpointed before an uncertain create without altering frozen address fields',async()=>{
 const evidence={addressValidation:'fresh-private-proof',addressValidationExpiresAt:'2099-01-01T00:00:00.000Z'},data={title:'Átmeneti mentéshibát túlélő otthon',type:'Lakás',locationId:'city:Debrecen',street:testStreetName(),houseNumber:'1/C',price:'65',area:'60',rooms:2,wholeRooms:2,halfRooms:0,condition:'Jó',floor:1,buildingFloors:3,addressValidation:'expired-proof',addressValidationExpiresAt:'2020-01-01T00:00:00.000Z'},draft=onboardingHelpers.prepareDraftForAuth(onboardingHelpers.createDraft('property',data));let writes=0,checks=0;
 const t=await setup({hosted:true,authenticated:true,hash:'#onboarding',regionStorage:{[onboardingHelpers.DRAFT_STORAGE_KEY]:JSON.stringify(draft)},apiOverrides:{saveEntity:(...args)=>ApiModel.prototype.saveEntity.apply({validatePropertyAddress:async()=>{checks++;return evidence;},call:async()=>{writes++;throw apiError('A mentés átmenetileg nem érhető el.',503);}},args)}});await settle();await settle();
 assert.equal(checks,1,t.document.getElementById('onboarding-save-error')?.textContent||'Address preflight did not run');assert.equal(writes,1);const saved=storedOnboarding(t);assert.equal(saved.phase,'saving');assert.equal(saved.creationRequestId,draft.creationRequestId);for(const field of ['data','completedData','creationData']){assert.equal(saved[field].addressValidation,evidence.addressValidation);assert.equal(saved[field].houseNumber,'1/C');assert.equal(saved[field].street,data.street);assert.equal(saved[field].title,data.title);}assert.match(t.document.getElementById('app').innerHTML,/A mentés átmenetileg nem érhető el/);
});

test('an owned property whose location evidence expires before Save rechecks at location and cannot publish a rejected address',async()=>{
 let now=Date.now(),checks=0,writes=0;class EditorClock extends Date{static now(){return now;}}
 const t=await setup({Date:EditorClock,initialRaw:configuredCriteriaRaw('property')}),validate=t.model.validatePropertyAddress;t.ui.openEditor('property','own-p1');await chooseLocation(t,'city:Debrecen');setEditorValues(t,{street:testStreetName(t),houseNumber:'5'});
 t.model.validatePropertyAddress=async(...args)=>{checks++;if(checks>1)throw Object.assign(new Error('A megadott cím nem azonosítható pontosan.'),{code:'PROPERTY_ADDRESS_INVALID',status:400});return {...await validate(...args),addressValidation:'owned-current-proof',addressValidationExpiresAt:new Date(now+60000).toISOString()};};
 t.model.saveEntity=()=>{writes++;throw new Error('Rejected location cannot publish an owned property');};await advanceEditor(t,5);assert.equal(checks,1);now+=120000;await submitEditor(t);await settle();assert.equal(checks,2);assert.equal(writes,0);assert.equal(editorStep(t),1);const note=t.document.getElementById('property-address-status');assert.match(note.textContent,/nem azonosítható/);assert.equal(note.classList.contains('is-error'),true);
});

test('a large property summary links to galleries but only embeds lazy thumbnails for managed photos',async()=>{
 const raw=configuredCriteriaRaw('property'),property=raw.properties.find(item=>item.id==='own-p1');
 property.images=Array.from({length:110},(_,i)=>'https://photos.example/property-photos/'+i.toString(16).padStart(32,'0')+'/gallery.webp');
 const t=await setup({initialRaw:raw});
 await t.click({action:'active-criteria-summary'});
 const {html}=criteriaRow(t,'images');
 assert.equal((html.match(/<img [^>]+\/thumb\.webp"[^>]+loading="lazy"/g)||[]).length,110);
 assert.equal((html.match(/href="[^"]+\/gallery\.webp"/g)||[]).length,110);
 assert.doesNotMatch(html,/<img [^>]+\/gallery\.webp"/);
});
