/** Canonical postal streets for disposable CI scenarios; coordinates remain explicitly synthetic. */
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';

const streets = JSON.parse(gunzipSync(readFileSync(new URL('../dist/data/streets.json.gz', import.meta.url)))).slice(1);
const byId = new Map(streets.map(street => [street.id, street]));
const defaults = new Map();
export function testStreetAddress(input = {}) {
  const city = input.city || 'Debrecen';
  const district = city !== 'Budapest' ? '' : input.locationId?.startsWith('district:Budapest:')
    ? ['I.','II.','III.','IV.','V.','VI.','VII.','VIII.','IX.','X.','XI.','XII.','XIII.','XIV.','XV.','XVI.','XVII.','XVIII.','XIX.','XX.','XXI.','XXII.','XXIII.'][Number(input.locationId.split(':').at(-1)) - 1]
    : input.district || '';
  const key = city + ':' + district;
  let row = defaults.get(key);
  if (!row) {
    const candidates = streets.filter(street => street.city === city && (!district || street.district === district));
    row = city === 'Debrecen' ? candidates.find(street => street.streetName === 'Böszörményi út') : null;
    row ??= candidates[0];
    if (!row) throw new Error('The CI address needs a canonical street in ' + key);
    defaults.set(key, row);
  }
  return {street: row.streetName, streetId: row.id, houseNumber: '1', postalCode: null};
}

export function withTestAddress(path, method, body) {
  if (!body || body.noPostalAddress === true || !['POST', 'PUT'].includes(method) || !/^\/properties(?:\/[^/]+)?$/.test(path)) return body;
  const dummy = !Object.hasOwn(body, 'street') || body.street === 'OTTHONRA TEST';
  if (!dummy) return body;
  const canonical = testStreetAddress(body);
  const selected = byId.get(body.streetId);
  if (selected) Object.assign(canonical, {street: selected.streetName, streetId: selected.id});
  return {
    ...body,
    street: canonical.street,
    ...(!Object.hasOwn(body, 'streetId') ? {streetId: canonical.streetId} : {}),
    ...(!Object.hasOwn(body, 'houseNumber') ? {houseNumber: body.address?.match(/(\d+[A-Za-z/]*)\.?$/)?.[1] || '1'} : {}),
    ...(!Object.hasOwn(body, 'postalCode') ? {postalCode: null} : {})
  };
}
