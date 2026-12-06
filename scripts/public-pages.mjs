/** Public HTML is generated at deployment; it is not downloaded by the SPA. */
import {campaignPage, campaignMetadata} from '../dist/campaign-pages.js';

const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function publicSitePolicy({environment = 'test', indexingEnabled = false, publicOrigin} = {}) {
  if (!['test','development','production'].includes(environment) || typeof indexingEnabled !== 'boolean') throw new Error('Invalid public site environment.');
  let origin = null;
  if (publicOrigin) {
    let url;
    try { url = new URL(publicOrigin); } catch { throw new Error('An explicit HTTPS public origin is required.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash
      || !url.hostname.includes('.') || /(^|\.)(localhost|web\.app|firebaseapp\.com|run\.app)$/.test(url.hostname)
      || /^[\d.]+$/.test(url.hostname) || url.hostname.includes(':')) throw new Error('Use the final public domain, not a development or service address.');
    origin = url.origin;
  }
  if (indexingEnabled && (environment !== 'production' || !origin)) throw new Error('Indexing requires production and its explicit final public origin.');
  if (indexingEnabled) {
    const host=new URL(origin).hostname;
    if (/\.(?:local|test|invalid)$/.test(host) || ['dev','test','staging','preview'].includes(host.split('.')[0])) throw new Error('A development hostname cannot become the indexed production site.');
  }
  return Object.freeze({indexable: indexingEnabled && environment === 'production', origin});
}

export function publicDocument(template, {title, description, path, content}, policy) {
  if (!/^\/(?:[a-z-]+\/)?$/.test(path)) throw new Error('Invalid static public page path.');
  if (!/<head>[\s\S]*<\/head>/.test(template) || !/<div id="app">[\s\S]*<\/div>\s*<div id="modal-root"/.test(template)) throw new Error('The public HTML template is incomplete.');
  const canonical = policy.origin ? new URL(path, policy.origin).href : null;
  const metadata = [
    `<title>${escape(title)}</title>`,
    `<meta name="description" content="${escape(description)}">`,
    `<meta name="robots" content="${policy.indexable ? 'index, follow' : 'noindex, nofollow'}">`,
    `<meta property="og:type" content="website"><meta property="og:site_name" content="lakáspiac.com"><meta property="og:locale" content="hu_HU">`,
    `<meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}">`,
    `<meta name="twitter:card" content="summary"><meta name="twitter:title" content="${escape(title)}"><meta name="twitter:description" content="${escape(description)}">`,
    ...(canonical ? [`<link rel="canonical" href="${escape(canonical)}"><meta property="og:url" content="${escape(canonical)}">`] : [])
  ].join('\n');
  return template
    .replace(/<title>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\b[^>]*(?:name=["'](?:description|robots|twitter:[^"']+)["']|property=["']og:[^"']+["'])[^>]*>/gi, '')
    .replace(/<link\b[^>]*rel=["']canonical["'][^>]*>/gi, '')
    .replace('</head>', `${metadata}\n${template.includes('href="/campaign-pages.css"') ? '' : '<link rel="stylesheet" href="/campaign-pages.css">\n'}</head>`)
    .replace(/(<div id="app">)[\s\S]*?(<\/div>\s*<div id="modal-root")/, (_, start, end) => start + content + end);
}

export function publicPages(template, options = {}) {
  const policy = publicSitePolicy(options);
  const pages = new Map();
  pages.set('index.html', publicDocument(template, {
    path: '/', title: 'lakáspiac.com – Találj otthont, érd el a vevőidet',
    description: 'Eladnád az ingatlanod vagy otthont keresel? A lakáspiac.com a pontos igények és a kölcsönös érdeklődés alapján kapcsol össze, kéretlen megkeresések nélkül.',
    content: '<main class="campaign-page"><a class="campaign-brand" href="/">lakáspiac.com</a><h1>Találj otthont, érd el a vevőidet!</h1><p>Ingatlanok és otthonkeresők egymásra találnak a pontos igények alapján.</p><section><h2>Ingatlant adnál el?</h2><p>Érd el a potenciális vevőidet, ismerd meg a piaci igényeket, és kérj valódi visszajelzést kéretlen telefonok nélkül.</p><a href="/eladoknak/">Megnézem, hogyan működik eladóként</a></section><section><h2>Otthont keresel?</h2><p>Tedd közzé a pontos igényeidet, maradj inkognitóban, és ne görgesd újra ugyanazokat a hirdetéseket.</p><a href="/otthonkeresoknek/">Megnézem, hogyan működik keresőként</a></section></main>'
  }, policy));
  for (const audience of ['seller','buyer']) {
    const meta = campaignMetadata(audience);
    pages.set(meta.path.slice(1) + 'index.html', publicDocument(template, {...meta, content:campaignPage(audience)}, policy));
  }
  // Crawlers must be allowed to read the public pages' noindex response. A
  // blanket Disallow:/ can leave URL-only entries in a search index.
  pages.set('robots.txt', `User-agent: *\nDisallow: /api/\n${policy.indexable ? `\nSitemap: ${policy.origin}/sitemap.xml\n` : ''}`);
  return pages;
}
