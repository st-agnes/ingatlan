// Generated from dist/data/credit-pricing.json; run node scripts/generate-credit-pricing.mjs after changing prices.
export const CREDIT_CURRENCY = "HUF";
export const CREDIT_UNIT_PRICE_HUF = 250;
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

export const CREDIT_PACKAGES = Object.freeze([20,60,150].map(amount =>
  Object.freeze({amount, costHuf: creditsPriceHuf(amount)})));
export const creditPackages = CREDIT_PACKAGES;
