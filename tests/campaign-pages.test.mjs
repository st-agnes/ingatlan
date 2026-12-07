import test from 'node:test';
import assert from 'node:assert/strict';
import {access} from 'node:fs/promises';
import {campaignPage, campaignMetadata, campaignAudience} from '../dist/campaign-pages.js';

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
  assert.equal(campaignAudience('/eladoknak/extra'),null);
  assert.throws(()=>campaignPage('unknown'));
});
