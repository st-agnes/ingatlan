import {withTestAddress} from './smoke-address.mjs';
import {checkFormRefinements,verifyFormRefinementPersistence} from './form-refinements-smoke.mjs';
/** Real API/MySQL attribute regression. Only disposable loopback environments. */
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile, chmod} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
const origin = new URL(process.argv[2] || 'http://127.0.0.1:3000');
if (origin.protocol !== 'http:' || !['localhost','127.0.0.1','[::1]'].includes(origin.hostname)
    || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Use only a disposable loopback API.');
const fixturePath = resolve('.local/attributes-upgrade-fixture.json');
async function call(path, {token, method='GET', body, status=200, message}={}) {
 body=withTestAddress(path,method,body);
  const response = await fetch(new URL('/api'+path, origin), {method, redirect:'error', signal:AbortSignal.timeout(20000),
    headers:{...(token?{Authorization:`Bearer ${token}`} : {}), ...(body === undefined ? {} : {'Content-Type':'application/json'})},
    ...(body === undefined ? {} : {body:JSON.stringify(body)})});
  assert.equal(response.status,status,`${method} ${path}: HTTP ${response.status}`);
  if(message){const error=await response.json();assert.equal(error.message,message,'Contact validation must explain the blocked description');return error;}
  // Invalid JSON numeric types are rejected by ASP.NET before the endpoint,
  // whose Development 400 response is plain text rather than a JSON payload.
  return response.status === 204 || status >= 400 ? null : response.json();
}
const propertyFields = ['condition','building','constructionAge','view','ceilingHeight','floor','floorIsUpperRange','buildingFloors','heatingType','insulated','energyRating','airConditioning','privateGarden','solarPanels','parkingType'];
const searchFields = ['conditions','buildings','constructionAges','views','ceilingHeight','floors','excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'];
async function verify(fixture) {
  const [seller,buyer] = await Promise.all([call('/me/entities',{token:fixture.seller}),call('/me/entities',{token:fixture.buyer})]);
  const property = seller.properties.find(x=>x.id === fixture.propertyId);
  const search = buyer.searchRequests.find(x=>x.id === fixture.searchId);
  assert.ok(property); assert.ok(search);
  for(const field of propertyFields)assert.deepEqual(property[field],fixture.property[field],`Property ${field} was not preserved`);
  for(const field of searchFields)assert.deepEqual(search[field],fixture.search[field],`Search ${field} was not preserved`);
  assert.equal(property.insulated,false); assert.equal(property.solarPanels,false); assert.equal(property.airConditioning,true);
  assert.equal(property.floor,12, 'An existing floor above 11 must retain its actual value');
  assert.equal(property.floorIsUpperRange,false,'A legacy exact floor must not become an imprecise range');
  assert.equal(property.buildingFloors,14);assert.equal(property.privateGarden,true);assert.equal(Object.hasOwn(property,'sharedGarden'),false,'The removed garden field must be absent');
  for(const field of ['excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'])assert.equal(search[field],true,field+' must survive a restart');
  assert.equal(Object.hasOwn(search,'sharedGarden'),false,'The removed garden criterion must be absent');
  assert.equal(search.minRooms,3,'Whole-room search bounds must retain their exact value after a restart');
  await verifyFormRefinementPersistence(fixture.refinements,seller,buyer,call);
}
if (process.argv[3] === '--verify') {
  await verify(JSON.parse(await readFile(fixturePath,'utf8')));
  console.log('Attribute restart preservation passed: selections, false/null distinction and actual floor survive.');
} else {
  const suffix=Date.now()+'-'+Math.random().toString(16).slice(2);
  const account=async name=>(await call('/auth/register',{method:'POST',body:{name:'Attributes '+name,email:`attrs-${name}-${suffix}@example.test`,password:'AttributeSmoke2026!',phone:'+36 30 555 0801'}})).accessToken;
  const buyer=await account('buyer'),seller=await account('seller');
  const baseProperty={condition:'Átlagos',floor:0,buildingFloors:0,hideStreet:true,hideHouseNumber:true,title:'Opcionális adatok API-próbája',city:'Budapest',locationId:'district:Budapest:13',district:'XIII.',type:'Lakás',price:80000000,area:70,rooms:3,balcony:false,elevator:false,images:[]};
  const propertyBody={...baseProperty,condition:'Jó',building:'Tégla',constructionAge:'10–30 év közötti',view:'Kertre néző',ceilingHeight:'3 m feletti',floor:12,buildingFloors:14,heatingType:'Hőszivattyú',insulated:false,energyRating:'A+',airConditioning:true,privateGarden:true,sharedGarden:true,solarPanels:false,parkingType:'Udvari beálló'};
  const searchBody={title:'Több opcionális választás API-próbája',city:'Budapest',locationIds:['district:Budapest:13'],type:'Lakás',minPrice:null,maxPrice:100000000,minArea:40,maxArea:null,minRooms:3,maxRooms:null,balcony:false,elevator:false,conditions:['Átlagos','Jó'],buildings:['Tégla','Panel'],constructionAges:['10–30 év közötti','31–40 év közötti'],views:['Kertre néző','Panorámás'],ceilingHeight:'3 m feletti',floors:[11],excludeTopFloor:true,excludeGroundFloorAndBelow:true,airConditioning:true,privateGarden:true,sharedGarden:true};
  const property=await call('/properties',{token:seller,method:'POST',body:propertyBody,status:201});
  const search=await call('/searches',{token:buyer,method:'POST',body:searchBody,status:201});
  assert.deepEqual(search.floors,[8],'A legacy upper-floor selection must normalize to the current eighth-or-above bucket');
  assert.equal(Object.hasOwn(property,'sharedGarden'),false);assert.equal(Object.hasOwn(search,'sharedGarden'),false,'Legacy input must never recreate the removed criterion');
  const excluded=[];
  for(const change of [{condition:'Felújítandó'},{building:'Vályog'},{constructionAge:'Több mint 50 éves'},{view:'Udvari'},{ceilingHeight:'3 m alatti'},{floor:3},{buildingFloors:12},{airConditioning:false},{privateGarden:false}]) {
    excluded.push(await call('/properties',{token:seller,method:'POST',body:{...propertyBody,...change},status:201}));
  }
  const unknown=await call('/properties',{token:seller,method:'POST',body:baseProperty,status:201});
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:search.id}});
  const feed=await call('/feed',{token:buyer});
  assert.ok(feed.items.some(x=>x.propertyId===property.id));
  assert.ok(feed.items.every(x=>![...excluded,unknown].some(p=>p.id===x.propertyId)));
  const card=feed.items.find(x=>x.propertyId===property.id).property;
  for(const field of propertyFields)assert.deepEqual(card[field],property[field],`Feed lost property ${field}`);
  for(const candidate of [...excluded,unknown]) await call('/decisions',{token:buyer,method:'POST',body:{propertyId:candidate.id,searchRequestId:search.id,liked:true},status:400});
  await call('/decisions',{token:buyer,method:'POST',body:{propertyId:property.id,searchRequestId:search.id,liked:true}});
  const cleared={...searchBody,conditions:[],buildings:[],constructionAges:[],views:[],ceilingHeight:'',floors:[],excludeTopFloor:false,excludeGroundFloorAndBelow:false,airConditioning:false,privateGarden:false,sharedGarden:false};
  await call('/searches/'+search.id,{token:buyer,method:'PUT',body:cleared});
  assert.ok((await call('/feed',{token:buyer})).items.some(x=>x.propertyId===unknown.id),'Empty optional filters must include a property with only its required metadata');
  const upperOnly=await call('/searches',{token:buyer,method:'POST',body:{...searchBody,title:'Földszint és szuterén kizárása',minPrice:propertyBody.price,maxPrice:propertyBody.price,minArea:propertyBody.area,maxArea:propertyBody.area,minRooms:propertyBody.rooms,maxRooms:propertyBody.rooms,floors:[],excludeTopFloor:false,excludeGroundFloorAndBelow:true},status:201});
  const lower=[];
  for(const floor of [0,-1])lower.push(await call('/properties',{token:seller,method:'POST',body:{...propertyBody,floor},status:201}));
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:upperOnly.id}});
  const upperFeed=await call('/feed',{token:buyer});
  assert.ok(upperFeed.items.some(item=>item.propertyId===property.id),'An upper-floor home satisfies an otherwise unrestricted floor exclusion');
  assert.ok(upperFeed.items.every(item=>![unknown,...lower].some(home=>home.id===item.propertyId)),'Ground and basement floors, including a property with unspecified optional attributes, cannot be perfect matches for the exclusion');
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:search.id}});
  const duplicate=await call('/searches/'+search.id,{token:buyer,method:'PUT',body:{...searchBody,conditions:['Jó','Jó'],floors:[11,11]}});
  assert.deepEqual(duplicate.conditions,['Jó']);assert.deepEqual(duplicate.floors,[8]);
  await call('/searches/'+search.id,{token:buyer,method:'PUT',body:searchBody});
  for(const field of ['condition','building','constructionAge','view','ceilingHeight']) await call('/properties',{token:seller,method:'POST',body:{...propertyBody,[field]:'Ismeretlen opció'},status:400});
  for(const buildingFloors of [-1,201,1.5,11])await call('/properties',{token:seller,method:'POST',body:{...propertyBody,buildingFloors},status:400});
  for(const [field,value] of [['conditions',['Ismeretlen']],['buildings',['Ismeretlen']],['constructionAges',['Ismeretlen']],['views',['Ismeretlen']],['floors',[12]],['conditions',[null]],['ceilingHeight','Ismeretlen']]) {
    await call('/searches',{token:buyer,method:'POST',body:{...searchBody,[field]:value},status:400});
  }
  for(const field of ['condition','floor','buildingFloors']){
    const omitted={...propertyBody};delete omitted[field];
    for(const body of [omitted,{...propertyBody,[field]:null}]){
      await call('/properties',{token:seller,method:'POST',body,status:400});
      await call('/properties/'+property.id,{token:seller,method:'PUT',body,status:400});
    }
  }
  await call('/properties',{token:seller,method:'POST',body:{...propertyBody,condition:''},status:400});
  const blank={...propertyBody,building:null,constructionAge:null,view:null,ceilingHeight:null,heatingType:null,insulated:null,energyRating:null,airConditioning:null,privateGarden:null,sharedGarden:null,solarPanels:null,parkingType:null,parkingTypes:[]};
  const reset=await call('/properties/'+property.id,{token:seller,method:'PUT',body:blank});
  for(const field of ['building','constructionAge','view','ceilingHeight','heatingType','energyRating','parkingType'])assert.equal(reset[field],'');
  for(const field of ['insulated','airConditioning','privateGarden','solarPanels'])assert.equal(reset[field],null);
  assert.equal(reset.condition,'Jó');assert.equal(reset.floor,12);assert.equal(reset.buildingFloors,14,'Clearing optional metadata must retain the required floor data');
  const restored=await call('/properties/'+property.id,{token:seller,method:'PUT',body:propertyBody});
  const refinements=await checkFormRefinements({call,buyer,seller,baseProperty});
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:search.id}});
  const fixture={buyer,seller,propertyId:property.id,searchId:search.id,property:restored,search,refinements};
  await verify(fixture);
  await mkdir(dirname(fixturePath),{recursive:true});
  await writeFile(fixturePath,JSON.stringify(fixture),{mode:0o600});await chmod(fixturePath,0o600);
  console.log('Attribute API integration passed: optional persistence, OR/AND filters, missing optional data exclusion, required condition/floor validation, optional clearing, false/null and the 8+ search bucket; incompatible decisions rejected.');
}
