import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CREDIT_CURRENCY,CREDIT_UNIT_PRICE_HUF,creditUnitPriceHuf,CREDIT_PACKAGES,creditPackages,creditsPriceHuf,formatCreditPrice} from '../dist/credit-pricing.js';
import {CREDIT_PRICING_SOURCE,generateCreditPricing,renderCreditPricingModule,validateCreditPricing} from '../scripts/generate-credit-pricing.mjs';

const normalized = text => text.replace(/\s/g, ' ');

test('one canonical credit price supplies exact uniform package prices and Hungarian display', async () => {
  const config = JSON.parse(await readFile(CREDIT_PRICING_SOURCE, 'utf8'));
  assert.equal(config.creditUnitPriceHuf, 250);
  assert.equal(CREDIT_UNIT_PRICE_HUF, config.creditUnitPriceHuf);
  assert.equal(creditUnitPriceHuf, CREDIT_UNIT_PRICE_HUF);
  assert.equal(CREDIT_CURRENCY, config.currency);
  assert.deepEqual(CREDIT_PACKAGES, [{amount:20,costHuf:5000},{amount:60,costHuf:15000},{amount:150,costHuf:37500}]);
  assert.equal(creditPackages, CREDIT_PACKAGES);
  assert.equal(creditsPriceHuf(), 250);
  assert.equal(creditsPriceHuf(0), 0);
  assert.equal(normalized(formatCreditPrice(1)), '250 Ft');
  assert.equal(normalized(formatCreditPrice(20)), '5 000 Ft');
  assert.equal(normalized(formatCreditPrice(150)), '37 500 Ft');
  assert.ok(Object.isFrozen(CREDIT_PACKAGES));
  assert.ok(CREDIT_PACKAGES.every(Object.isFrozen));
  await generateCreditPricing({check:true});
});

test('invalid credit quantities cannot produce a rounded, negative or unsafe money amount', () => {
  for (const amount of [-1,0.5,NaN,Infinity,'1',Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => creditsPriceHuf(amount), TypeError);
    assert.throws(() => formatCreditPrice(amount), TypeError);
  }
});

test('the generator fails on stale output and a single source edit changes every generated amount', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'credit-pricing-'));
  try {
    const source = join(directory, 'prices.json'), output = join(directory, 'prices.js');
    const config = {currency:'HUF',creditUnitPriceHuf:250,packageCredits:[20,60,150]};
    await writeFile(source, JSON.stringify(config));
    await assert.rejects(generateCreditPricing({source,output,check:true}), /missing/);
    await generateCreditPricing({source,output});
    await generateCreditPricing({source,output,check:true});
    await writeFile(source, JSON.stringify({...config,creditUnitPriceHuf:300}));
    await assert.rejects(generateCreditPricing({source,output,check:true}), /stale/);
    await generateCreditPricing({source,output});
    const generated = await readFile(output, 'utf8');
    const module = await import('data:text/javascript;base64,' + Buffer.from(generated).toString('base64'));
    assert.equal(module.creditsPriceHuf(1),300);
    assert.deepEqual(module.CREDIT_PACKAGES.map(item=>item.costHuf),[6000,18000,45000]);
    assert.equal(normalized(module.formatCreditPrice(60)),'18 000 Ft');
  } finally { await rm(directory,{recursive:true,force:true}); }
});

test('invalid source data cannot publish unsupported currencies, fractional prices or duplicate packages', () => {
  const valid = {currency:'HUF',creditUnitPriceHuf:250,packageCredits:[20,60,150]};
  for (const invalid of [null,{}, {...valid,currency:'EUR'}, {...valid,creditUnitPriceHuf:0},
    {...valid,creditUnitPriceHuf:250.5}, {...valid,creditUnitPriceHuf:1_000_001},
    {...valid,packageCredits:[]}, {...valid,packageCredits:[20,20]}, {...valid,packageCredits:[-1]},
    {...valid,packageCredits:[1.5]}, {...valid,packageCredits:[10_001]}]) {
    assert.throws(()=>validateCreditPricing(invalid),/Invalid credit pricing/);
    assert.throws(()=>renderCreditPricingModule(invalid),/Invalid credit pricing/);
  }
});
