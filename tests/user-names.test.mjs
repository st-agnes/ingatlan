import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeUserNames,userDisplayName,publicUserFirstName} from '../dist/user-names.js';

test('declared given names take precedence over a legacy display name and preserve multiple given names',()=>{
  const user={firstName:' Anna  Mária ',lastName:' Kovács ',name:'Másik Név'};
  assert.deepEqual(normalizeUserNames(user,{strict:true}),{firstName:'Anna Mária',lastName:'Kovács'});
  assert.equal(userDisplayName(user),'Kovács Anna Mária');
  assert.equal(publicUserFirstName(user),'Anna Mária');
  assert.equal(user.firstName,' Anna  Mária ','Reading names never mutates the source record');
});

test('only the given name is required and an explicit empty given name cannot fall back to a legacy name',()=>{
  assert.deepEqual(normalizeUserNames({firstName:'Á'},{strict:true}),{firstName:'Á',lastName:''});
  for(const firstName of ['',null,' \t '])assert.throws(()=>normalizeUserNames({firstName,name:'Nagy Anna'},{strict:true}),/keresztnév/);
  assert.throws(()=>normalizeUserNames({firstName:'Anna',lastName:'a'.repeat(101)},{strict:true}),/vezetéknév/);
  assert.throws(()=>normalizeUserNames({firstName:'a'.repeat(101)},{strict:true}),/keresztnév/);
});

test('old full names remain readable while declared family names never reach public author text',()=>{
  assert.deepEqual(normalizeUserNames({name:'Nagy Anna'}),{firstName:'Anna',lastName:'Nagy'});
  assert.deepEqual(normalizeUserNames({name:'Anna'}),{firstName:'Anna',lastName:''});
  assert.equal(userDisplayName({name:'Nagy Anna'}),'Nagy Anna');
  assert.equal(publicUserFirstName({firstName:'Anna',lastName:'Titkos Vezetéknév'}),'Anna');
  assert.deepEqual(normalizeUserNames(null),{firstName:'',lastName:''});
});

test('contact-bearing and markup-like declared given names stay out of public cards',()=>{
  for(const firstName of ['anna@example.com','<Anna>','Anna +36 30 123 4567','www.example.com','Anna123'])
    assert.equal(publicUserFirstName({firstName,lastName:'Nagy'}),'');
});
