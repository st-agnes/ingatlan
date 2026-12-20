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
  return `<svg${className ? ` class="${escapeAttribute(className)}"` : ''} data-icon="contact" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path data-part="phone" d="M8.5 13.5a12 12 0 0 0 3.9 3.1l1.4-1.4a1 1 0 0 1 1.1-.2l3 1.3a1 1 0 0 1 .6.9V20a1 1 0 0 1-1.1 1A16 16 0 0 1 2 5.6 1 1 0 0 1 3 4.5h2.7a1 1 0 0 1 .9.6l1.3 3a1 1 0 0 1-.2 1.1l-1.4 1.4a12 12 0 0 0 2.2 2.9Z"/><path data-part="message" d="M12 2h9a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-4l-3 2v-2h-2a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1ZM14 5h5M14 8h3"/></svg>`;
}

/** One shared two-choice presentation for discovery, listing pages and incoming interests. */
export function decisionDockMarkup({className='',passAction='pass',likeAction='like',data={},passData={},likeData={},
  passClass='',likeClass='',disabled=false,passDisabled=disabled,likeDisabled=disabled,decision=null,cost=0,
  message='',messageClass='',label='Döntés a hirdetésről',passLabel=PASS_LABEL,likeLabel=INTEREST_LABEL}={}) {
  const selected=['liked','passed'].includes(decision)?decision:null,terminal=!!selected;
  const charge=Number.isFinite(Number(cost))?Math.max(0,Number(cost)):0;
  const attributes=values=>Object.entries(values).filter(([key])=>/^[a-z][a-z0-9-]*$/.test(key))
    .map(([key,value])=>` data-${key}="${escapeAttribute(value)}"`).join('');
  const button=(liked,action,extra,extraClass,unavailable)=>`<button type="button" class="decision${liked?' like':''}${extraClass?' '+escapeAttribute(extraClass):''}${selected===(liked?'liked':'passed')?' is-selected':''}" data-action="${escapeAttribute(action)}"${attributes({...data,...extra})} aria-label="${escapeAttribute(liked?likeLabel+(charge?', '+charge+' kredit':''):passLabel)}" aria-pressed="${selected===(liked?'liked':'passed')}"${unavailable||terminal?' disabled':''}>${liked?interestIconMarkup():'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg>'}</button>`;
  return `<div class="decision-dock${className?' '+escapeAttribute(className):''}" role="group" aria-label="${escapeAttribute(label)}"${selected?` data-decision="${selected}"`:''}>${message?`<p class="decision-dock-message${messageClass?' '+escapeAttribute(messageClass):''}" role="status">${escapeAttribute(message)}</p>`:''}<div class="card-actions">${button(false,passAction,passData,passClass,passDisabled)}${button(true,likeAction,likeData,likeClass,likeDisabled)}</div><div class="decision-labels"><span class="decision-pass-caption"><span>${escapeAttribute(passLabel)}</span>${selected==='passed'?'<small class="decision-choice-mark">Ezt választottad</small>':''}</span><span class="decision-like-caption"><span>${escapeAttribute(likeLabel)}</span>${charge?`<small>${charge} kredit</small>`:''}${selected==='liked'?'<small class="decision-choice-mark">Ezt választottad</small>':''}</span></div></div>`;
}

/** The same authorized-contact choice is used on matched cards and public details. */
export function mutualContactMarkup({className='',action='contact',data={}}={}) {
  const attributes=Object.entries(data).filter(([key])=>/^[a-z][a-z0-9-]*$/.test(key))
    .map(([key,value])=>` data-${key}="${escapeAttribute(value)}"`).join('');
  return `<div class="mutual-contact-panel${className?' '+escapeAttribute(className):''}" role="group" aria-label="Kölcsönös érdeklődés"><p class="mutual-contact-title public-listing-mutual-title" role="status">${interestIconMarkup()}<strong>Az érdeklődés kölcsönös!</strong></p><button type="button" class="btn btn-orange" data-action="${escapeAttribute(action)}"${attributes}>${interestIconMarkup()}Kapcsolatfelvétel</button></div>`;
}
