import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {publicSitePolicy, publicPages, publicDocument} from '../scripts/public-pages.mjs';

const template = await readFile(new URL('../dist/index.html',import.meta.url),'utf8');

test('default/test public HTML contains meaningful campaign copy but cannot advertise an indexable domain', () => {
  const pages=publicPages(template);
  assert.deepEqual([...pages.keys()],['index.html','eladoknak/index.html','otthonkeresoknek/index.html','robots.txt']);
  for (const [name,html] of pages) {
    if (!name.endsWith('.html')) continue;
    assert.match(html,/<h1[\s>]/);
    assert.match(html,/<meta name="robots" content="noindex, nofollow">/);
    assert.match(html,/<script[^>]+src="\/runtime-config.js"/);
    assert.doesNotMatch(html,/<link rel="canonical"|property="og:url"/);
  }
  assert.doesNotMatch(pages.get('robots.txt'),/Sitemap:|^Disallow:\s*\/$/m);
  assert.match(pages.get('eladoknak/index.html'),/kind=property/);
  assert.match(pages.get('otthonkeresoknek/index.html'),/kind=search/);
});

test('production indexing requires an explicit final HTTPS origin and a separate opt-in', () => {
  for (const options of [
    {indexingEnabled:true}, {environment:'production',indexingEnabled:true},
    {environment:'test',indexingEnabled:true,publicOrigin:'https://otthonra.example'},
    ...['http://otthonra.example','https://user:pass@otthonra.example','https://otthonra.example/path',
      'https://otthonra.example/?q=1','https://otthonra.example/#landing','https://127.0.0.1',
      'https://dev.otthonra.example','https://staging.otthonra.example','https://otthonra.test',
      'https://otthonra-dev-123.web.app','https://app.run.app','https://app.firebaseapp.com'].map(publicOrigin=>({environment:'production',indexingEnabled:true,publicOrigin}))
  ]) assert.throws(()=>publicSitePolicy(options));
  assert.equal(publicSitePolicy({environment:'production',publicOrigin:'https://otthonra.example'}).indexable,false);
  const pages=publicPages(template,{environment:'production',indexingEnabled:true,publicOrigin:'https://otthonra.example'});
  assert.match(pages.get('eladoknak/index.html'),/<link rel="canonical" href="https:\/\/otthonra.example\/eladoknak\/">/);
  assert.match(pages.get('otthonkeresoknek/index.html'),/content="index, follow"/);
  assert.match(pages.get('robots.txt'),/Sitemap: https:\/\/otthonra.example\/sitemap.xml/);
});

test('page metadata is escaped, unique and replaces old metadata without modifying the source', () => {
  const html=publicDocument(template,{title:'Teszt <script>&"',description:'" onload="bad',path:'/eladoknak/',content:'<main><h1>Tartalom</h1></main>'},publicSitePolicy());
  assert.equal((html.match(/<title>/g)||[]).length,1);
  assert.equal((html.match(/name="description"/g)||[]).length,1);
  assert.match(html,/<title>Teszt &lt;script&gt;&amp;&quot;<\/title>/);
  assert.doesNotMatch(html,/<script>&|content="" onload/);
  assert.match(html,/<div id="app"><main><h1>Tartalom<\/h1><\/main><\/div><div id="modal-root"/);
  assert.doesNotMatch(template,/name="robots"/);
  assert.equal((html.match(/href="\/campaign-pages.css"/g)||[]).length,1);
});
