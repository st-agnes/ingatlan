import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeHouseNumber,validateCataloguePropertyAddress} from '../dist/property-address.js';
import {streetDemoData} from '../dist/street-demo-data.js';

test('lettered house numbers have one canonical spelling while numeric ranges remain distinct',()=>{
  for(const value of ['1/C.','1.c.','1c','1 c','1.c','1-C','1\\c','1_c','1:c','1,c',' 1 / c . ','1\u00a0C','1\tc','１／ｃ'])
    assert.equal(normalizeHouseNumber(value),'1/C',value);
  assert.equal(normalizeHouseNumber('12.'),'12');
  assert.equal(normalizeHouseNumber('12-14.'),'12-14');
  assert.equal(normalizeHouseNumber('12/14'),'12/14');
  for(const value of ['',null,'C1','1?c','1#c','1<script>','1\u0000c','123456','1..','1/'])
    assert.throws(()=>normalizeHouseNumber(value),/házszám/);
});

test('demo early validation requires one actual scoped catalogue street and returns no invented coordinate',()=>{
  const street=streetDemoData.find(item=>item.city==='Debrecen');
  assert.ok(street);
  const address={locationId:'city:Debrecen',street:street.streetName,houseNumber:'1.c.',postalCode:street.postalCodes[0]};
  const result=validateCataloguePropertyAddress(address,streetDemoData);
  assert.equal(result.streetId,street.id);assert.equal(result.houseNumber,'1/C');
  assert.deepEqual(Object.keys(result).sort(),['city','district','houseNumber','locationId','postalCode','street','streetId']);
  for(const invalid of [{...address,street:'Nemlétező példa utca'},{...address,locationId:'city:Szeged'},{...address,streetId:'street:'+'0'.repeat(24)}])
    assert.throws(()=>validateCataloguePropertyAddress(invalid,streetDemoData),/katalógus/);
});
