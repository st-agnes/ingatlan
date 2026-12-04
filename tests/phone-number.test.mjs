import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeHungarianPhone,HUNGARIAN_PHONE_ERROR_MESSAGE,HUNGARIAN_PHONE_REQUIRED_MESSAGE} from '../dist/phone-number.js';

const cases=JSON.parse(readFileSync(new URL('../backend/fixtures/hungarian-phone-cases.json',import.meta.url),'utf8'));
for(const example of cases)test(`Hungarian mobile number: ${example.id}`,()=>{
  if(example.expected!==null){
    assert.equal(normalizeHungarianPhone(example.input),example.expected);
    assert.equal(normalizeHungarianPhone(example.expected),example.expected,'Canonical numbers remain stable on repeated saves');
  }else assert.throws(()=>normalizeHungarianPhone(example.input),/telefonszám/);
});

test('phone input is not coerced from booleans, objects or numeric values',()=>{
  for(const value of [undefined,false,true,36305550199,{},[],['+36305550199']])assert.throws(()=>normalizeHungarianPhone(value),{message:HUNGARIAN_PHONE_REQUIRED_MESSAGE});
});

test('missing input and malformed Hungarian mobile input have useful separate messages',()=>{
  for(const value of [null,'',' \t\r\n '])assert.throws(()=>normalizeHungarianPhone(value),{message:HUNGARIAN_PHONE_REQUIRED_MESSAGE});
  for(const value of ['+44 20 7946 0958','+36 1 555 0199','+36 30 555019'])assert.throws(()=>normalizeHungarianPhone(value),{message:HUNGARIAN_PHONE_ERROR_MESSAGE});
});

test('formatting may fill the existing forty-character field without expanding its limit',()=>{
  const formatted='+36'+' '.repeat(27)+'30 5550199';
  assert.equal(formatted.length,40);
  assert.equal(normalizeHungarianPhone(formatted),'+36305550199');
  assert.throws(()=>normalizeHungarianPhone(formatted.replace('  ','   ')),/telefonszám/);
});
