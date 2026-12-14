import test from 'node:test';
import assert from 'node:assert/strict';
import {safePropertyPhotoUrls,propertyPhotoVariants,propertyPhotoThumbnail,renderPropertyPhotoCollage,openPropertyPhotoGallery} from '../dist/property-photo-gallery.js';
import {DEFAULT_PHOTO_CAPACITY,MAX_PAID_PROPERTY_PHOTOS,MAX_PROPERTY_PHOTOS} from '../dist/property-photo-policy.js';

const managed=(index=1,variant='gallery.webp')=>`https://photos.example/property-photos/${String(index).padStart(32,'0')}/${variant}`;

test('managed photos choose deterministic variants without touching legacy URLs',()=>{
 const image=managed(12),variants=propertyPhotoVariants(image);
 assert.deepEqual(variants,{thumbnail:managed(12,'thumb.webp'),gallery:image,preview:managed(12,'preview.jpg')});
 assert.deepEqual(propertyPhotoVariants(variants.thumbnail),variants);assert.deepEqual(propertyPhotoVariants(variants.preview),variants);
 assert.equal(propertyPhotoThumbnail(image),variants.thumbnail);
 const relative='/property-photos/'+'ab'.repeat(16)+'/gallery.webp';assert.equal(propertyPhotoThumbnail(relative),relative.replace('gallery.webp','thumb.webp'));
 for(const legacy of ['https://example.test/old.jpg?v=2#one','/assets/living.jpg','https://example.test/property-photos/not-an-opaque-id/gallery.webp'])assert.deepEqual(propertyPhotoVariants(legacy),{thumbnail:legacy,gallery:legacy,preview:legacy});
 assert.equal(propertyPhotoVariants(image+'?v=3#view').preview,managed(12,'preview.jpg')+'?v=3#view');
});

test('photo URLs reject executable, malformed and traversing input while preserving owned illustrations',()=>{
 const safe=['https://example.test/a.jpg','/assets/living.jpg',managed()],unsafe=['javascript:alert(1)','data:image/svg+xml,<svg/>','http://example.test/a.jpg','//example.test/a.jpg','/assets/../runtime-config.js','/assets/%2e%2e/runtime-config.js','/other/image.jpg','https://','https://user:pass@example.test/a.jpg','https://example.test/a b.jpg','https://example.test/\nimage.jpg','https:\\example.test/a.jpg',' '+managed()];
 assert.deepEqual(safePropertyPhotoUrls([...safe,...unsafe]),safe);
 for(const image of unsafe)assert.deepEqual(propertyPhotoVariants(image),{thumbnail:'',gallery:'',preview:''});
 assert.deepEqual(safePropertyPhotoUrls(null),[]);assert.equal(renderPropertyPhotoCollage(unsafe),'');
});

test('collages retain the original photo order and bound DOM images to five',()=>{
 for(const count of [1,2,4,5,6,10,30,MAX_PROPERTY_PHOTOS]){
  const images=Array.from({length:count},(_,index)=>managed(index)),html=renderPropertyPhotoCollage(images,{title:'Napos otthon',context:'test-detail'}),visible=Math.min(5,count);
  assert.equal((html.match(/<img /g)||[]).length,visible);assert.equal((html.match(/<button /g)||[]).length,visible);
  assert.match(html,new RegExp('data-photo-count="'+visible+'"'));assert.match(html,/data-photo-gallery-context="test-detail"/);
  for(let index=0;index<visible;index++){assert.ok(html.includes('data-photo-index="'+index+'"'));assert.ok(html.includes(index===0?images[index]:propertyPhotoThumbnail(images[index])));}
  if(count>visible)assert.match(html,new RegExp('class="property-photo-more" aria-hidden="true">\\+'+(count-visible)+'<'));else assert.doesNotMatch(html,/property-photo-more/);
  assert.doesNotMatch(html,/data-action="photo(?:-index)?"|data-dir=|<a /);
  for(const image of images.slice(visible))assert.ok(!html.includes(image),'Hidden photos are loaded only when selected in the lightbox');
 }
});

test('the shared maximum retains ten free plus one hundred paid photos while rendering five tiles and the correct remaining count',()=>{
 assert.equal(DEFAULT_PHOTO_CAPACITY,10);assert.equal(MAX_PAID_PROPERTY_PHOTOS,100);assert.equal(MAX_PROPERTY_PHOTOS,DEFAULT_PHOTO_CAPACITY+MAX_PAID_PROPERTY_PHOTOS);
 const images=Array.from({length:MAX_PROPERTY_PHOTOS+1},(_,index)=>managed(index)),safe=safePropertyPhotoUrls(images),html=renderPropertyPhotoCollage(images);
 assert.equal(safe.length,MAX_PROPERTY_PHOTOS);assert.equal(safe.at(-1),images[MAX_PROPERTY_PHOTOS-1]);assert.ok(!safe.includes(images[MAX_PROPERTY_PHOTOS]));
 assert.equal((html.match(/<img /g)||[]).length,5);assert.ok(html.includes('>+'+(MAX_PROPERTY_PHOTOS-5)+'</span>'));assert.ok(html.includes('5/'+MAX_PROPERTY_PHOTOS+'. kép megnyitása, további '+(MAX_PROPERTY_PHOTOS-5)+' kép'));
});

test('collage labels and contexts escape untrusted copy without HTML or event injection',()=>{
 const html=renderPropertyPhotoCollage(['https://example.test/photo.jpg?x="quoted"&y=1'],{title:'<img src=x onerror=alert(1)> "Napfény"',context:'x" onclick="alert(1)'});
 assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; &quot;Napfény&quot;'));assert.ok(html.includes('data-photo-context="x&quot; onclick=&quot;alert(1)"'));
 assert.doesNotMatch(html,/<img src=x|\sonclick="alert|\sonerror="/);assert.match(html,/src="https:\/\/example\.test\/photo\.jpg\?x=&quot;quoted&quot;&amp;y=1"/);
});

class Element {
 constructor(tag,document){this.tagName=tag.toUpperCase();this.document=document;this.children=[];this.handlers=new Map();this.attributes={};this.style={};this.hidden=false;this.disabled=false;this.isConnected=false;this.className='';this.classList={add:name=>{this.className+=' '+name;}};}
 set innerHTML(html){this.html=html;this.nodes=[];for(const match of html.matchAll(/<(button|div|p|h2)\b([^>]*)>/g)){const node=new Element(match[1],this.document);node.className=match[2].match(/class="([^"]*)"/)?.[1]||'';node.hidden=/\bhidden\b/.test(match[2]);this.nodes.push(node);}}
 querySelector(selector){return this.nodes.find(node=>node.className.split(' ').includes(selector.slice(1)));}
 querySelectorAll(selector){return this.nodes.filter(node=>node.tagName===selector.toUpperCase());}
 setAttribute(name,value){this.attributes[name]=String(value);if(name==='open')this.open=true;}
 addEventListener(type,handler){const listeners=this.handlers.get(type)||[];listeners.push(handler);this.handlers.set(type,listeners);}
 emit(type,values={}){const event={target:this,defaultPrevented:false,stopped:false,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},...values};for(const handler of this.handlers.get(type)||[])handler(event);return event;}
 append(node){this.children.push(node);node.parent=this;node.isConnected=true;}
 prepend(node){this.children.unshift(node);node.parent=this;node.isConnected=true;}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(node=>node!==this);this.isConnected=false;}
 focus(){this.document.activeElement=this;this.focusCount=(this.focusCount||0)+1;}
 showModal(){this.open=true;this.nativeModalOpened=true;}
 close(){this.open=false;this.emit('close');}
}
function documentFixture(){const document={createElement(tag){return new Element(tag,this);},documentElement:{style:{overflow:'scroll'}},activeElement:null};document.body=new Element('body',document);return document;}
async function withDocument(run){const previous=globalThis.document;globalThis.document=documentFixture();try{return await run(globalThis.document);}finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}}

test('lightbox opens the clicked photo, wraps by keyboard, retains one image and restores the opener',async()=>withDocument(document=>{
 const opener=document.createElement('button');document.body.append(opener);opener.focus();const underlyingModal=document.createElement('section');document.body.append(underlyingModal);let closed=0;
 const images=Array.from({length:7},(_,index)=>managed(index)),close=openPropertyPhotoGallery({images,index:4,title:'Erkélyes otthon',opener,onClose:()=>closed++}),dialog=document.body.children.at(-1),canvas=dialog.querySelector('.property-photo-lightbox-canvas'),status=dialog.querySelector('.property-photo-lightbox-status');
 try{
  assert.equal(dialog.tagName,'DIALOG');assert.equal(dialog.nativeModalOpened,true);assert.equal(status.textContent,'5 / 7');assert.equal(canvas.children.length,1);assert.equal(canvas.children[0].src,images[4]);assert.equal(document.documentElement.style.overflow,'hidden');
  const next=dialog.emit('keydown',{key:'ArrowRight'});assert.equal(next.defaultPrevented,true);assert.equal(next.stopped,true);assert.equal(status.textContent,'6 / 7');assert.equal(canvas.children.length,1);
  dialog.emit('keydown',{key:'ArrowRight'});dialog.emit('keydown',{key:'ArrowRight'});assert.equal(status.textContent,'1 / 7');dialog.emit('keydown',{key:'ArrowLeft'});assert.equal(status.textContent,'7 / 7');
  const escape=dialog.emit('keydown',{key:'Escape'});assert.equal(escape.stopped,true);assert.equal(dialog.isConnected,false);assert.equal(underlyingModal.isConnected,true);assert.equal(document.activeElement,opener);assert.equal(document.documentElement.style.overflow,'scroll');assert.equal(closed,1);close();assert.equal(closed,1);
 }finally{close();}
}));

test('gallery gestures accept horizontal swipes, preserve vertical gestures and recover from failed images',async()=>withDocument(document=>{
 const close=openPropertyPhotoGallery({images:[managed(1),managed(2)],index:0}),dialog=document.body.children.at(-1),canvas=dialog.querySelector('.property-photo-lightbox-canvas'),status=dialog.querySelector('.property-photo-lightbox-status'),error=dialog.querySelector('.property-photo-lightbox-error');
 try{
  canvas.emit('pointerdown',{pointerType:'touch',pointerId:1,clientX:200,clientY:100});canvas.emit('pointerup',{pointerId:1,clientX:205,clientY:250});assert.equal(status.textContent,'1 / 2');
  canvas.emit('pointerdown',{pointerType:'touch',pointerId:2,clientX:200,clientY:100});canvas.emit('pointerup',{pointerId:2,clientX:90,clientY:110});assert.equal(status.textContent,'2 / 2');
  const failed=canvas.children[0];failed.emit('error');assert.equal(error.hidden,false);assert.equal(failed.hidden,true);
  dialog.querySelector('.property-photo-lightbox-previous').emit('click');assert.equal(status.textContent,'1 / 2');assert.equal(error.hidden,true);assert.equal(canvas.children.length,1);assert.notEqual(canvas.children[0],failed);
  failed.emit('error');assert.equal(error.hidden,true,'A late image error cannot replace the newly selected photo');
 }finally{close();}
}));

test('a gallery traps focus and replacing it closes only the old gallery',async()=>withDocument(document=>{
 const opener=document.createElement('button');document.body.append(opener);let oldClosed=0;
 const firstClose=openPropertyPhotoGallery({images:[managed()],opener,onClose:()=>oldClosed++}),first=document.body.children.at(-1);
 const closeButton=first.querySelector('.property-photo-lightbox-close');assert.equal(first.querySelector('.property-photo-lightbox-previous').hidden,true);assert.equal(first.querySelector('.property-photo-lightbox-next').hidden,true);
 closeButton.focus();const tab=first.emit('keydown',{key:'Tab'});assert.equal(tab.defaultPrevented,true);assert.equal(document.activeElement,closeButton);
 const secondClose=openPropertyPhotoGallery({images:[managed(2)],opener});
 try{assert.equal(oldClosed,1);assert.equal(first.isConnected,false);assert.equal(document.body.children.filter(node=>node.tagName==='DIALOG').length,1);assert.equal(document.documentElement.style.overflow,'hidden');firstClose();assert.equal(document.documentElement.style.overflow,'hidden');}
 finally{secondClose();}
 assert.equal(document.activeElement,opener);assert.equal(document.documentElement.style.overflow,'scroll');
}));

test('the highest-capacity gallery opens its last photo without preloading any of the other images',async()=>withDocument(document=>{
 const images=Array.from({length:MAX_PROPERTY_PHOTOS},(_,index)=>managed(index)),close=openPropertyPhotoGallery({images,index:MAX_PROPERTY_PHOTOS-1}),dialog=document.body.children.at(-1),canvas=dialog.querySelector('.property-photo-lightbox-canvas'),status=dialog.querySelector('.property-photo-lightbox-status');
 try{assert.equal(status.textContent,`${MAX_PROPERTY_PHOTOS} / ${MAX_PROPERTY_PHOTOS}`);assert.equal(canvas.children.length,1);assert.equal(canvas.children[0].src,images.at(-1));dialog.emit('keydown',{key:'ArrowRight'});assert.equal(status.textContent,`1 / ${MAX_PROPERTY_PHOTOS}`);assert.equal(canvas.children.length,1);assert.equal(canvas.children[0].src,images[0]);}
 finally{close();}
}));

test('importing and rendering without a browser stays safe and opening an empty gallery is a no-op',()=>{
 assert.equal(globalThis.document,undefined);assert.equal(typeof openPropertyPhotoGallery({images:[managed()]}),'function');assert.equal(typeof openPropertyPhotoGallery({images:[]}),'function');assert.equal(renderPropertyPhotoCollage([]),'');
});
