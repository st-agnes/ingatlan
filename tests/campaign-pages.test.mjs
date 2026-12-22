import test from 'node:test';
import assert from 'node:assert/strict';
import {access} from 'node:fs/promises';
import {campaignPage, campaignMetadata, campaignAudience, campaignBenefits, campaignBenefitIcon} from '../dist/campaign-pages.js';

test('each audience has readable public content and a direct no-auth wizard entry', async () => {
  for (const [audience,kind,path] of [['seller','property','/eladoknak/'],['buyer','search','/otthonkeresoknek/']]) {
    const meta=campaignMetadata(audience), html=campaignPage(audience);
    assert.equal(meta.path,path);assert.equal(campaignAudience(path),audience);
    assert.equal(campaignAudience(path.slice(0,-1)),audience);
    assert.ok(meta.title.length>20&&meta.description.length>50);
    assert.match(html,/<h1\b/);assert.match(html,/<main>/);
    assert.equal((html.match(/class="btn btn-orange campaign-primary"/g)||[]).length,2);
    for (const match of html.matchAll(/class="btn btn-orange campaign-primary"[^>]*href="([^"]+)"[^>]*data-kind="([^"]+)"/g)) {
      assert.equal(match[1],`/#onboarding?kind=${kind}`);assert.equal(match[2],kind);
    }
    for (const [,asset] of html.matchAll(/src="(\/assets\/[^"?]+)"/g)) await access(new URL('../dist'+asset,import.meta.url));
    assert.doesNotMatch(html,/<script|googletagmanager|google-analytics|doubleclick|gtag\(/i,'Campaign content must not activate tracking or advertising');
    assert.match(html,/kölcsönös (?:az )?érdeklődés/i);
  }
  assert.match(campaignPage('seller'),/data-discovery-when-signed-in="true"/,'The general seller campaign CTA can route an existing account to discovery');
  assert.equal(campaignAudience('/eladoknak/extra'),null);
  assert.throws(()=>campaignPage('unknown'));
});

test('homepage benefit data shares the updated audience copy without exposing mutable source data', () => {
  const seller=campaignBenefits('seller'),buyer=campaignBenefits('buyer');
  assert.equal(seller.length,4);assert.equal(buyer.length,6);
  assert.deepEqual(seller[2],{icon:'home',title:'Hirdess ingyenesen, képekkel',copy:'A lakáspiac.com-on ingyenesen adhatsz fel hirdetést, 10 db képpel.'});
  assert.match(buyer[0].copy,/végigböngészned ezer, számodra irreleváns találatot\./);
  assert.equal(buyer[2].title,'Válogass olyan ingatlanokból is, melyek sehol máshol nem találhatók meg.');
  assert.match(buyer[3].copy,/Nyugodtan megoszthatod a keresésedet a világgal,/);
  assert.match(buyer[5].copy,/^Nem csak te találhatod meg a hozzád illő ingatlant/);
  for(const [audience,benefits] of [['seller',seller],['buyer',buyer]]){
    const html=campaignPage(audience);
    for(const {icon,title,copy} of benefits){assert.ok(icon);assert.ok(html.includes(title));assert.ok(html.includes(copy));assert.ok(html.includes(campaignBenefitIcon(icon)),'The homepage can reuse exactly the campaign benefit illustration');}
  }
  buyer[0].title='Changed by a consumer';buyer.pop();
  assert.equal(campaignBenefits('buyer').length,6);assert.notEqual(campaignBenefits('buyer')[0].title,'Changed by a consumer');
  assert.throws(()=>campaignBenefits('unknown'));
});
