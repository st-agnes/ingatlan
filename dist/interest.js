import {normalizeHungarianPhone} from './phone-number.js';

/** Shared presentation for expressing interest; billing still uses ordinary decisions. */
export const INTEREST_LABEL = 'Vegyük fel a kapcsolatot!';
export const PASS_LABEL = 'Nem az igazi';
export const INTEREST_SENT_MESSAGE = 'Elküldtük érdeklődésedet! Most a másik félen a sor, hogy felvegyétek a kapcsolatot.';

const escapeAttribute = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

const quickActionNumber=value=>new Intl.NumberFormat('hu-HU',{maximumFractionDigits:1}).format(value);
const quickActionPaths={chat:'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6A8.4 8.4 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8v.5Z',phone:'M22 16.9V20a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3 5.2 2 2 0 0 1 5 3h3l2 5-3 2a16 16 0 0 0 7 7l2-3Z',mail:'M3 5h18v14H3ZM3 5l9 8 9-8'};
export const connectionActionIconMarkup=name=>`<svg class="" viewBox="0 0 24 24" aria-hidden="true"><path d="${quickActionPaths[name]||quickActionPaths.chat}"/></svg>`;

/** Authorized contacts share the same icons, safe targets and three choices. */
export function connectionQuickActionsMarkup(match,{chatAction='open-chat',className=''}={}) {
  const partner=match?.partner||{};let phone='';
  try{phone=normalizeHungarianPhone(partner.phone);}catch{}
  const email=typeof partner.email==='string'?partner.email.trim():'',emailValid=email.length<=254&&/^[^\s\u0000-\u001f\u007f-\u009f@<>(),;:"\\?%&#]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(email),unread=Number(match?.unread),unreadCount=Number.isFinite(unread)&&unread>0?Math.floor(unread):0;
  const contact=(label,name,href)=>href?`<a class="connection-quick-action" data-action="connection-contact" href="${escapeAttribute(href)}">${connectionActionIconMarkup(name)}<span>${label}</span></a>`:`<span class="connection-quick-action is-unavailable" data-action="connection-contact" aria-disabled="true" aria-label="${label} nem érhető el">${connectionActionIconMarkup(name)}<span>${label}</span></span>`;
  return `<div class="connection-quick-actions${className?' '+escapeAttribute(className):''}" aria-label="Kapcsolatfelvétel"><button type="button" class="connection-quick-action" data-action="${escapeAttribute(chatAction)}" data-id="${escapeAttribute(match?.id)}">${connectionActionIconMarkup('chat')}<span>Üzenetek</span>${unreadCount?`<span class="connection-unread-badge" aria-label="${quickActionNumber(unreadCount)} olvasatlan üzenet">${quickActionNumber(unreadCount)} új</span>`:''}</button>${contact('Hívás','phone',phone?'tel:'+phone:'')}${contact('Email','mail',emailValid?'mailto:'+encodeURIComponent(email).replace(/%40/g,'@'):'')}</div>`;
}

/** A telephone handset and a separate message bubble remain legible at button size. */
export function interestIconMarkup(className = '') {
  return `<svg${className ? ` class="${escapeAttribute(className)}"` : ''} data-icon="contact" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path data-part="phone" d="M3.3 8h2.1l1.5 3.5-1.5 1.4a11 11 0 0 0 5.7 5.7l1.4-1.5 3.5 1.5v2.1a1.2 1.2 0 0 1-1.3 1.2A14.3 14.3 0 0 1 2.1 9.3 1.2 1.2 0 0 1 3.3 8Z"/><path data-part="message" d="M11 2.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-4l-3.5 2.5v-2.5H11a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1ZM13 5.5h6M13 7.8h4"/></svg>`;
}

/** One shared two-choice presentation for discovery, listing pages and incoming interests. */
export function decisionCreditMarkup(value){
 const charge=Number.isFinite(Number(value))?Math.max(0,Number(value)):0;
 return charge?` <span class="decision-credit-cost" role="img" aria-label="${charge} kredit"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle class="decision-credit-rim" cx="12" cy="12" r="7.6"/><text x="12" y="12" dominant-baseline="central" text-anchor="middle">${charge}</text></svg></span>`:'';
}
export function decisionDockMarkup({className='',passAction='pass',likeAction='like',data={},passData={},likeData={},
  passClass='',likeClass='',disabled=false,passDisabled=disabled,likeDisabled=disabled,decision=null,cost=0,
  message='',messageClass='',label='Döntés a hirdetésről',passLabel=null,likeLabel=null,incomingRequest=null,advanceAfterPass=false,reconsider=false}={}) {
  const selected=['liked','passed'].includes(decision)?decision:null,terminal=!!selected&&!reconsider;
  const request=!terminal&&incomingRequest?.action?incomingRequest:null;
  const passCaption=passLabel??(advanceAfterPass?(request?'Köszönöm, nem,\nlássuk a következőt!':'Nem az igazi,\nlássuk a következőt!'):(request?'Köszönöm, nem':'Nem az igazi'));
  const likeCaption=likeLabel??(request?'Elfogadom, vegyük fel\na kapcsolatot!':'Vegyük fel\na kapcsolatot!');
  const charge=Number.isFinite(Number(cost))?Math.max(0,Number(cost)):0;
  const attributes=values=>Object.entries(values).filter(([key])=>/^[a-z][a-z0-9-]*$/.test(key))
    .map(([key,value])=>` data-${key}="${escapeAttribute(value)}"`).join('');
  const caption=value=>escapeAttribute(value).replace(/\n/g,'<br>\n');
  const accessibleCaption=value=>String(value).replace(/\s+/g,' ').trim();
  const credit=decisionCreditMarkup(charge);
  const button=(liked,action,extra,extraClass,unavailable)=>`<button type="button" class="decision${liked?' like':''}${extraClass?' '+escapeAttribute(extraClass):''}${selected===(liked?'liked':'passed')?' is-selected':''}" data-action="${escapeAttribute(action)}"${attributes({...data,...extra})} aria-label="${escapeAttribute(liked?accessibleCaption(likeCaption)+(charge?', '+charge+' kredit':''):accessibleCaption(passCaption))}" aria-pressed="${selected===(liked?'liked':'passed')}"${unavailable||terminal?' disabled':''}>${liked?interestIconMarkup():'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg>'}</button>`;
  const senderName=String(request?.senderName||'Hirdető').trim()||'Hirdető';
  const requestTab=request?`<button type="button" class="decision-incoming-request" data-action="${escapeAttribute(request.action)}"${attributes(request.data||{})} aria-haspopup="dialog" aria-label="${escapeAttribute(senderName)} fel szeretné venni veled a kapcsolatot. Elfogadod?"${disabled?' disabled':''}><span class="decision-incoming-first-line"><span class="decision-incoming-sender" title="${escapeAttribute(senderName)}">${escapeAttribute(senderName)}</span><span>fel szeretné venni</span></span><span class="decision-incoming-second-line">veled a kapcsolatot. Elfogadod?</span></button>`:'';
  return `<div class="decision-dock${className?' '+escapeAttribute(className):''}${request?' has-incoming-request':''}" role="group" aria-label="${escapeAttribute(label)}"${selected?` data-decision="${selected}"`:''}>${requestTab}${message?`<p class="decision-dock-message${messageClass?' '+escapeAttribute(messageClass):''}" role="status">${escapeAttribute(message)}</p>`:''}<div class="card-actions">${button(false,passAction,passData,passClass,passDisabled)}${button(true,likeAction,likeData,likeClass,likeDisabled)}</div><div class="decision-labels"><span class="decision-pass-caption${passDisabled||terminal?' is-disabled':''}"><span class="decision-caption-text">${caption(passCaption)}</span>${selected==='passed'&&!reconsider?'<small class="decision-choice-mark">Ezt választottad</small>':''}</span><span class="decision-like-caption${likeDisabled||terminal?' is-disabled':''}"><span class="decision-caption-text">${caption(likeCaption)}${credit}</span>${selected==='liked'&&!reconsider?'<small class="decision-choice-mark">Ezt választottad</small>':''}</span></div></div>`;
}

/** The same authorized-contact choice is used on matched cards and public details. */
export function mutualContactMarkup({className='',action='contact',data={}}={}) {
  const attributes=Object.entries(data).filter(([key])=>/^[a-z][a-z0-9-]*$/.test(key))
    .map(([key,value])=>` data-${key}="${escapeAttribute(value)}"`).join('');
  return `<div class="mutual-contact-panel${className?' '+escapeAttribute(className):''}" role="group" aria-label="Kölcsönös érdeklődés"><p class="mutual-contact-title public-listing-mutual-title" role="status">${interestIconMarkup()}<strong>Az érdeklődés kölcsönös!</strong></p><button type="button" class="btn btn-orange" data-action="${escapeAttribute(action)}"${attributes}>${interestIconMarkup()}Kapcsolatfelvétel</button></div>`;
}
