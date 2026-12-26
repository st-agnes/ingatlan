import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeHouseNumber,validateCataloguePropertyAddress,hasNoPostalAddress,validateMapPropertyAddress} from '../dist/property-address.js';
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

test('map-only land addresses require a selected Hungarian settlement and an explicit finite point',()=>{
 const input={type:'Telek',noPostalAddress:true,locationId:'city:Debrecen',mapLatitude:'47.53',mapLongitude:'21.63',street:'Ignore',houseNumber:'Ignore',provider:'PRIVATE'};
 const canonical={locationId:'city:Debrecen',city:'Debrecen',district:'',noPostalAddress:true,street:'',streetId:null,houseNumber:'',postalCode:'',mapLatitude:47.53,mapLongitude:21.63};
 assert.deepEqual(validateMapPropertyAddress(input),canonical);
 assert.deepEqual(validateMapPropertyAddress({type:'Telek',locationId:input.locationId,addressDetails:{noPostalAddress:true,latitude:47.53,longitude:21.63}}),canonical);
 assert.equal(hasNoPostalAddress({noPostalAddress:false,addressDetails:{noPostalAddress:true}}),false,'An explicit postal mode overrides an old owner address');
 for(const invalid of [{...input,type:'Ház'},{...input,noPostalAddress:false},{...input,locationId:'street:aae22ff8e2d0fa698c0291dc'},...['',null,true,NaN,Infinity,'invalid',0,90,[47.53],{valueOf:()=>47.53}].map(mapLatitude=>({...input,mapLatitude})),...['',null,false,NaN,Infinity,0,180].map(mapLongitude=>({...input,mapLongitude}))])
   assert.throws(()=>validateMapPropertyAddress(invalid),/település|telek|térkép/);
 assert.throws(()=>validateMapPropertyAddress({...input,mapLatitude:'',addressDetails:{noPostalAddress:true,latitude:47.53,longitude:21.63}}),/térkép/,'A cleared editor point cannot be revived from old metadata');
});
