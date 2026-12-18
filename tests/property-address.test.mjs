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

test('an explicit trusted street identity disambiguates equal Budapest street names before narrowing its district',()=>{
 const streets=[{id:'street:21838f4ab0faca27ab21b936',kind:'street',city:'Budapest',district:'II.',streetName:'Nádor utca',postalCodes:['1029']},
   {id:'street:355740bed13e780fde94a78c',kind:'street',city:'Budapest',district:'V.',streetName:'Nádor utca',postalCodes:['1051']}];
 const input={locationId:'city:Budapest',street:'Nádor utca',houseNumber:'12',streetId:streets[1].id};
 assert.equal(validateCataloguePropertyAddress(input,streets).locationId,'district:Budapest:5');
 assert.throws(()=>validateCataloguePropertyAddress({...input,streetId:null},streets),/katalógus/);
 assert.throws(()=>validateCataloguePropertyAddress({...input,streetId:streets[0].id,postalCode:'1051'},streets),/katalógus/);
});
