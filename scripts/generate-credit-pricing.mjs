/** One canonical price file feeds both the embedded API and the buildless browser. */
import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const CREDIT_PRICING_SOURCE = fileURLToPath(new URL('../dist/data/credit-pricing.json', import.meta.url));
export const CREDIT_PRICING_MODULE = fileURLToPath(new URL('../dist/credit-pricing.js', import.meta.url));

export function validateCreditPricing(config) {
  if (!config || config.currency !== 'HUF' || !Number.isSafeInteger(config.creditUnitPriceHuf)
    || config.creditUnitPriceHuf < 1 || config.creditUnitPriceHuf > 1_000_000
    || !Array.isArray(config.packageCredits) || config.packageCredits.length < 1 || config.packageCredits.length > 10
    || config.packageCredits.some(amount => !Number.isSafeInteger(amount) || amount < 1 || amount > 10_000)
    || new Set(config.packageCredits).size !== config.packageCredits.length)
    throw new Error('Invalid credit pricing: use HUF, a positive integer unit price and unique positive package sizes.');
  return {currency: 'HUF', creditUnitPriceHuf: config.creditUnitPriceHuf, packageCredits: [...config.packageCredits]};
}

export function renderCreditPricingModule(value) {
  const config = validateCreditPricing(value);
  return `// Generated from dist/data/credit-pricing.json; run node scripts/generate-credit-pricing.mjs after changing prices.
export const CREDIT_CURRENCY = ${JSON.stringify(config.currency)};
export const CREDIT_UNIT_PRICE_HUF = ${config.creditUnitPriceHuf};
export const creditUnitPriceHuf = CREDIT_UNIT_PRICE_HUF;
const formatter = new Intl.NumberFormat('hu-HU', {maximumFractionDigits: 0, useGrouping: 'always'});

export function creditsPriceHuf(amount = 1) {
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(amount * CREDIT_UNIT_PRICE_HUF))
    throw new TypeError('A kreditmennyiség nemnegatív egész szám legyen.');
  return amount * CREDIT_UNIT_PRICE_HUF;
}

export function formatCreditPrice(amount = 1) {
  return formatter.format(creditsPriceHuf(amount)) + ' Ft';
}

export const CREDIT_PACKAGES = Object.freeze(${JSON.stringify(config.packageCredits)}.map(amount =>
  Object.freeze({amount, costHuf: creditsPriceHuf(amount)})));
export const creditPackages = CREDIT_PACKAGES;
`;
}

export async function generateCreditPricing({source = CREDIT_PRICING_SOURCE, output = CREDIT_PRICING_MODULE, check = false} = {}) {
  const config = validateCreditPricing(JSON.parse(await readFile(source, 'utf8')));
  const expected = renderCreditPricingModule(config);
  if (check) {
    let actual;
    try { actual = await readFile(output, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') throw new Error('The credit pricing module is missing. Run node scripts/generate-credit-pricing.mjs.');
      throw error;
    }
    if (actual !== expected) throw new Error('The credit pricing module is stale. Run node scripts/generate-credit-pricing.mjs.');
  } else await writeFile(output, expected);
  return config;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.length === 1 && args[0] !== '--check') {
    console.error('Usage: node scripts/generate-credit-pricing.mjs [--check]'); process.exitCode = 1;
  } else generateCreditPricing({check: args[0] === '--check'}).then(config =>
    console.log(`Credit pricing ${args[0] === '--check' ? 'verified' : 'generated'}: ${config.creditUnitPriceHuf} Ft/credit.`)
  ).catch(error => { console.error(error.message); process.exitCode = 1; });
}
