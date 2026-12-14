import test from 'node:test';
import assert from 'node:assert/strict';
import {createModel} from '../dist/model.js';
import {MAX_PROPERTY_PHOTOS,MAX_PHOTO_UPLOAD_BYTES,normalizePhotoCapacity,photoCapacityCost} from '../dist/property-photo-policy.js';

test('photo places cost one credit each beyond ten free places, with a hundred-paid-place cap',()=>{
 assert.equal(MAX_PHOTO_UPLOAD_BYTES,15*1024*1024);assert.equal(MAX_PROPERTY_PHOTOS,110);
 assert.equal(normalizePhotoCapacity(11),11);assert.equal(normalizePhotoCapacity(19),19);
 assert.equal(photoCapacityCost(10,11),1);assert.equal(photoCapacityCost(10,20),10);
 assert.equal(photoCapacityCost(10,21),11);assert.equal(photoCapacityCost(20,21),1);
 assert.equal(photoCapacityCost(25,20),0);assert.equal(normalizePhotoCapacity(20,25),25);
 for(const value of [0,9,10.5,111,'abc',Infinity])assert.throws(()=>normalizePhotoCapacity(value));
});

function fixture(){const values=new Map(),storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};return createModel(storage);}
const urls=count=>Array.from({length:count},(_,index)=>`https://photos.example.test/${index}.webp`);

test('a keyed property save charges each selected paid place once and valid empty places remain reusable',()=>{
 const model=fixture(),before=model.getState(),base=structuredClone(before.properties[0]);
 const data={...base,title:'Fényképes családi otthon',images:urls(21),photoCapacity:21,photoPurchaseCredits:11};
 const request={creationRequestId:'4da8aa37-071d-461f-9f50-a3d2c3ddac26'};
 const saved=model.saveEntity('property',data,undefined,request);
 assert.equal(saved.photoCapacity,21);assert.equal(saved.images.length,21);
 assert.equal(model.getState().credits,before.credits-11);
 const replay=model.saveEntity('property',data,undefined,request);
 assert.equal(replay.id,saved.id);assert.equal(model.getState().credits,before.credits-11);
 assert.equal(model.getState().ledger.filter(row=>row.type==='photo_capacity').length,1);
 const removed=model.saveEntity('property',{...saved,images:[],photoCapacity:10},saved.id);
 assert.equal(removed.photoCapacity,21);assert.equal(model.getState().credits,before.credits-11);
 const replaced=model.saveEntity('property',{...removed,images:urls(21)},saved.id);
 assert.equal(replaced.photoCapacity,21);assert.equal(model.getState().credits,before.credits-11);
 const expanded=model.saveEntity('property',{...replaced,images:urls(22),photoCapacity:22,photoPurchaseCredits:1},saved.id);
 assert.equal(expanded.photoCapacity,22);assert.equal(model.getState().credits,before.credits-12);
});

test('an unaffordable expansion or too many photos rolls back the whole property write and debit',()=>{
 const model=fixture(),before=model.getState(),base=structuredClone(before.properties[0]);
 assert.throws(()=>model.saveEntity('property',{...base,title:'Túl sok képpel',images:urls(11)},base.id),/férőhely/);
 assert.throws(()=>model.saveEntity('property',{...base,title:'Nincs rá keret',images:urls(50),photoCapacity:50,photoPurchaseCredits:40},base.id),/kredit/);
 const after=model.getState();assert.equal(after.credits,before.credits);
 assert.deepEqual(after.properties,before.properties);assert.deepEqual(after.ledger,before.ledger);
});


test('removing an unpaid photo before creation reduces the purchased quantity instead of reserving unused places',()=>{
 const model=fixture(),before=model.getState(),base=structuredClone(before.properties[0]);
 const saved=model.saveEntity('property',{...base,title:'Egyetlen fizetett kép',images:urls(11),photoCapacity:12,photoPurchaseCredits:1});
 assert.equal(saved.photoCapacity,11);assert.equal(saved.photoSlots.length,1);assert.equal(model.getState().credits,before.credits-1);
});

test('a stale capacity selected before expiry never buys empty places when the saved photo is already expired',()=>{
 const values=new Map(),storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};let at='2027-01-01T10:00:00.000Z';const model=createModel(storage,()=>at),before=model.getState(),base=before.properties[0];
 const saved=model.saveEntity('property',{...base,title:'Lejáratkor mentett fotók',images:urls(11),photoCapacity:11,photoPurchaseCredits:1});const balance=model.getState().credits;
 at=saved.photoSlots[0].expiresAt;const edited=model.saveEntity('property',{...saved,title:'Módosított cím',photoCapacity:11},saved.id);
 assert.equal(edited.photoCapacity,10);assert.equal(edited.expiredPhotoCount,1);assert.equal(model.getState().credits,balance);assert.equal(edited.photoSlots.length,1,'An old desired total cannot authorize a phantom new place');
});
