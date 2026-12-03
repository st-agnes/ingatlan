import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile,readdir} from 'node:fs/promises';
import {gunzipSync,gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {getLocation,locations} from '../dist/locations.js';
import {geometryArea,neighborhoodZoom,chooseVisibleNeighborhoods,chooseSmallestFeature,pointInGeometry,chooseVisiblePlaceLabels} from '../dist/location-map.js';

const root=new URL('../',import.meta.url),directory=new URL('dist/data/map/',root);
const index=JSON.parse(await readFile(new URL('index.json',directory),'utf8'));
const hierarchyBytes=await readFile(new URL('hierarchy.json',directory));
const hierarchy=JSON.parse(hierarchyBytes),parents=hierarchy.parents;
const labelBytes=await readFile(new URL('labels.json',directory));
const labels=JSON.parse(labelBytes);
const sourceBytes=await readFile(new URL('dist/data/neighborhoods.json.gz',root));
const [header,...sourceRows]=JSON.parse(gunzipSync(sourceBytes));
const original=new Map(sourceRows.map(row=>[row.id,row]));
const canonical=locations.filter(item=>item.kind==='neighborhood');
const parts=geometry=>geometry.type==='Polygon'?[geometry.coordinates]:geometry.type==='MultiPolygon'?geometry.coordinates:assert.fail('Expected polygonal display geometry');
const topology=geometry=>parts(geometry).map(polygon=>polygon.length);
const allChunks=await Promise.all(index.cities.map(async city=>{
 const bytes=await readFile(new URL(city.file,directory));
 return {city,bytes,collection:JSON.parse(bytes)};
}));

function validBounds(bounds){
 assert.equal(bounds.length,4);assert.ok(bounds.every(Number.isFinite));
 assert.ok(bounds[0]>=16&&bounds[2]<=23&&bounds[1]>=45&&bounds[3]<=49);
 assert.ok(bounds[0]<bounds[2]&&bounds[1]<bounds[3]);
}

test('the display manifest pins the canonical source, all4308areas and every canonical town/district focus',()=>{
 assert.equal(index.schemaVersion,1);assert.equal(index.count,4308);assert.equal(index.displayOnly,true);
 assert.equal(index.sourceSha256,header.sourceSha256);
 assert.equal(index.municipalitiesSha256,header.testMunicipalitySourceSha256);
 assert.equal(index.version,'20261120-neighborhood-display-v1-367af069d58c-fb5f1293628b');
 assert.equal(index.cities.length,617);assert.equal(index.cities.reduce((sum,city)=>sum+city.count,0),4308);
 assert.equal(Object.keys(index.focus).length,3155+23+4308);
 for(const location of locations.filter(item=>['city','district','neighborhood'].includes(item.kind))){
  assert.ok(index.focus[location.id],`Missing focus bounds for ${location.id}`);validBounds(index.focus[location.id]);
 }
 assert.ok(index.attribution.some(value=>value.includes('OpenStreetMap contributors')));
 assert.ok(index.attribution.some(value=>value.includes('THIRD-PARTY-NOTICES.txt')));
 assert.match(index.sourceNotice,/unchanged full MySQL boundaries/);
});

test('content-addressed municipality files are the exact bounded lazy layer set',async()=>{
 assert.deepEqual((await readdir(directory)).filter(name=>name!=='style.json').sort(),['index.json','hierarchy.json','labels.json',...index.cities.map(city=>city.file),...labels.towns.map(town=>town.file)].sort());
 const names=new Set();let bytes=0,compressed=0;
 for(const {city,bytes:content,collection}of allChunks){
  assert.match(city.file,/^city-[a-f0-9]{20}\.json$/);assert.ok(!names.has(city.file));names.add(city.file);
  assert.equal(city.file,`city-${createHash('sha256').update(content).digest('hex').slice(0,20)}.json`);
  assert.equal(collection.type,'FeatureCollection');assert.equal(collection.version,index.version);
  assert.equal(collection.city,city.city);assert.equal(collection.features.length,city.count);validBounds(city.bounds);
  assert.ok(content.byteLength<=2*1024*1024,'Each city is bounded independently of the country');
  bytes+=content.byteLength;compressed+=gzipSync(content).length;
 }
 assert.ok(bytes<=8*1024*1024,'Only requested city files should cross the browser boundary');
 assert.ok(compressed<=2*1024*1024,'The entire catalogue stays modest even though it is never fetched eagerly');
 assert.ok(index.cities.every(city=>!Object.hasOwn(city,'geometry')));
 assert.ok(!Object.hasOwn(index,'features'),'The initial manifest cannot contain country-wide polygon coordinates');
});

test('all display polygons retain canonical identities and every original hole/multipart component',()=>{
 const seen=new Set();let inputVertices=0,displayVertices=0,holes=0,multipart=0;
 for(const {city,collection}of allChunks)for(const feature of collection.features){
  assert.equal(feature.type,'Feature');assert.ok(!seen.has(feature.id));seen.add(feature.id);
  const location=getLocation(feature.id),source=original.get(feature.id);assert.ok(location&&source);
  assert.equal(location.kind,'neighborhood');assert.equal(location.city,city.city);
  assert.deepEqual(Object.keys(feature.properties).sort(),['city','estimated','id','label','name']);
  assert.equal(feature.properties.id,feature.id);assert.equal(feature.properties.name,location.name);
  assert.equal(feature.properties.city,location.city);assert.equal(feature.properties.label,location.label);
  assert.equal(feature.properties.estimated,location.estimated);
  assert.deepEqual(feature.bbox,index.focus[feature.id]);validBounds(feature.bbox);
  assert.equal(feature.geometry.type,source.geometry.type);assert.deepEqual(topology(feature.geometry),topology(source.geometry));
  for(const polygon of parts(source.geometry))for(const ring of polygon)inputVertices+=ring.length;
  if(parts(feature.geometry).length>1)multipart++;
  for(const polygon of parts(feature.geometry)){
   holes+=polygon.length-1;
   for(const ring of polygon){
    assert.ok(ring.length>=4);assert.deepEqual(ring[0],ring.at(-1));displayVertices+=ring.length;
    const origin=ring[0];let area=0;
    for(let i=0;i<ring.length;i++){
     const point=ring[i];assert.equal(point.length,2);assert.ok(point.every(Number.isFinite));
     assert.ok(point[0]>=16&&point[0]<=23&&point[1]>=45&&point[1]<=49);
     if(i){const last=ring[i-1];area+=(last[0]-origin[0])*(point[1]-origin[1])-(point[0]-origin[0])*(last[1]-origin[1]);}
    }
    assert.notEqual(area,0,'Quantization cannot collapse small original rings');
   }
  }
 }
 assert.deepEqual([...seen].sort(),canonical.map(item=>item.id).sort());assert.equal(seen.size,4308);
 assert.ok(holes>0&&multipart>0,'Real hole and multipart cases must actually be exercised');
 assert.ok(displayVertices<inputVertices*.6,'Display simplification must remove at least40% of vertex work without losing tiny parts or holes');
});

test('Budapest ward focus uses the actual canonical ward outline rather than a whole-city fallback',()=>{
 const roman=['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII','XIII','XIV','XV','XVI','XVII','XVIII','XIX','XX','XXI','XXII','XXIII'];
 for(let number=1;number<=23;number++){
  const ward=canonical.find(item=>item.city==='Budapest'&&item.name===roman[number-1]+'. kerület');assert.ok(ward);
  assert.deepEqual(index.focus[`district:Budapest:${number}`],index.focus[ward.id]);
  assert.notDeepEqual(index.focus[`district:Budapest:${number}`],index.focus['city:Budapest']);
 }
});

test('a town without neighborhood boundaries still has real municipality focus bounds',()=>{
 const citiesWithAreas=new Set(index.cities.map(item=>item.city));
 const town=locations.find(item=>item.kind==='city'&&!citiesWithAreas.has(item.city));assert.ok(town);
 validBounds(index.focus[town.id]);
});

test('the separate containment forest is pinned, bounded and never treats mere size as a parent',()=>{
 assert.equal(hierarchy.schemaVersion,1);assert.equal(hierarchy.mapVersion,index.version);
 assert.equal(hierarchy.sourceSha256,index.sourceSha256);assert.equal(hierarchy.count,4308);
 assert.equal(hierarchy.version,'20261121-neighborhood-containment-v1-367af069d58c');
 assert.deepEqual(hierarchy.policy,{minimumCoverage:.95,maximumChildAreaRatio:.8});
 assert.ok(hierarchyBytes.length<=128*1024,'Hierarchy metadata must remain small and contain no coordinates');
 assert.ok(gzipSync(hierarchyBytes).length<=32*1024);
 assert.equal(Object.keys(parents).length,1169);
 for(const [child,parent]of Object.entries(parents)){
  const childLocation=getLocation(child),parentLocation=getLocation(parent);
  assert.equal(childLocation?.kind,'neighborhood');assert.equal(parentLocation?.kind,'neighborhood');
  assert.equal(childLocation.city,parentLocation.city,'A containment edge cannot cross a town boundary');
  assert.notEqual(child,parent);
  const chain=new Set([child]);let current=parent;
  while(current){assert.ok(!chain.has(current),'The hierarchy must be an acyclic forest');chain.add(current);current=parents[current];}
  const childArea=geometryArea(original.get(child).geometry),parentArea=geometryArea(original.get(parent).geometry);
  assert.ok(childArea/parentArea<=.81,'Near-identical alternative divisions must not become parent/child pairs');
 }
 assert.ok(!Object.hasOwn(hierarchy,'features')&&!Object.hasOwn(hierarchy,'coordinates'));
});

test('Budapest reveals genuinely contained wards while keeping their parent outlines',()=>{
 const {city,collection}=allChunks.find(chunk=>chunk.city.city==='Budapest');
 const features=collection.features,coarse=chooseVisibleNeighborhoods(features,city.bounds,8,parents);
 assert.equal(coarse.length,10,'Approximate source outliers remain independent instead of receiving invented parents');
 assert.equal(coarse.find(feature=>feature.properties.name==='Buda').id,'neighborhood:1f903296a1db8657f2fdb1f4');
 assert.equal(coarse.find(feature=>feature.properties.name==='Pest').id,'neighborhood:3c4a84155a32b95a18f2e0da');
 const pest=features.find(feature=>feature.properties.name==='Pest'),ward=features.find(feature=>feature.properties.name==='VI. kerület');
 assert.equal(parents[ward.id],pest.id,'The actual VI.kerület polygon is contained by Pest');
 assert.ok(!coarse.some(feature=>feature.id===ward.id));
 assert.deepEqual(chooseVisibleNeighborhoods(features,city.bounds,7,parents),[],'The initial country-wide view must not fetch/draw all neighborhoods');
 const wardZoom=neighborhoodZoom(ward,features,parents),medium=chooseVisibleNeighborhoods(features,city.bounds,wardZoom,parents);
 assert.equal(wardZoom,10);assert.ok(medium.some(feature=>feature.id===ward.id));assert.ok(medium.some(feature=>feature.id===pest.id));
 const fine=chooseVisibleNeighborhoods(features,city.bounds,18,parents);
 assert.equal(fine.length,463);assert.ok(coarse.every(parent=>fine.some(feature=>feature.id===parent.id)),'Outline-only parents stay available at closer zooms');
 assert.deepEqual(chooseVisibleNeighborhoods(features,city.bounds,10.75,parents).map(feature=>feature.id),medium.map(feature=>feature.id));
});

test('the adjacent Debrecen quarters named by the user stay visible together from the distant view onwards',()=>{
 const {city,collection}=allChunks.find(chunk=>chunk.city.city==='Debrecen'),features=collection.features;
 const peers=['Nagyerdőalja','Szentlászlófalva','Vénkert','Sestakert'].map(name=>features.find(feature=>feature.properties.name===name));
 assert.ok(peers.every(Boolean));
 for(const feature of peers){assert.ok(!Object.hasOwn(parents,feature.id));assert.equal(neighborhoodZoom(feature,features,parents),8);}
 for(const zoom of [8,9,10,12,14,16,18]){
  const visible=new Set(chooseVisibleNeighborhoods(features,city.bounds,zoom,parents).map(feature=>feature.id));
  for(const feature of peers)assert.ok(visible.has(feature.id),`${feature.properties.name} disappeared at zoom${zoom}`);
 }
});

test('every canonical area has positive actual area and stays reachable without changing source geometry',()=>{
 const reached=new Set();
 for(const {city,collection}of allChunks){
  const before=JSON.stringify(collection),features=collection.features;
  for(const feature of features){
   const area=geometryArea(feature.geometry),level=neighborhoodZoom(feature,features,parents);
   assert.ok(Number.isFinite(area)&&area>0,`Invalid actual area for ${feature.id}`);
   assert.ok(Number.isInteger(level)&&level>=8&&level<=18,`Unreachable zoom level for ${feature.id}`);
  }
  let previous=new Set();
  for(let zoom=8;zoom<=18;zoom++){
   const visible=chooseVisibleNeighborhoods(features,city.bounds,zoom,parents),current=new Set(visible.map(feature=>feature.id));
   for(const identity of previous)assert.ok(current.has(identity),'A visible outline cannot vanish merely because a smaller disjoint area appears');
   for(const feature of visible){assert.ok(neighborhoodZoom(feature,features,parents)<=zoom,`${feature.id} appeared before its containment depth`);reached.add(feature.id);}
   previous=current;
  }
  assert.equal(JSON.stringify(collection),before,'Runtime containment/area caches cannot rewrite pinned display data');
 }
 assert.deepEqual([...reached].sort(),canonical.map(location=>location.id).sort(),'All real polygons must be reachable by zoom18');
 assert.equal(reached.size,4308);
});

test('one click on a real visible Budapest overlap picks the smallest actual region independently of draw order',()=>{
 const {city,collection}=allChunks.find(chunk=>chunk.city.city==='Budapest');
 const visible=chooseVisibleNeighborhoods(collection.features,city.bounds,8,parents),point=[18.94,47.575];
 const hits=visible.filter(feature=>pointInGeometry(point,feature.geometry));
 assert.ok(hits.some(feature=>feature.properties.name==='Buda'));
 assert.ok(hits.some(feature=>feature.properties.name==='Pesthidegkút'),'This is an actual overlap, not two disjoint source areas');
 const expected='neighborhood:59a19c26acfc9057ac39a640';
 assert.equal(chooseSmallestFeature(visible,point)?.id,expected);
 assert.equal(chooseSmallestFeature([...visible].reverse(),point)?.id,expected);
 assert.ok(geometryArea(hits.find(feature=>feature.id===expected).geometry)<geometryArea(hits.find(feature=>feature.properties.name==='Buda').geometry));
});


test('canonical clickable labels cover every town, district and neighborhood without country polygon downloads',()=>{
 assert.equal(labels.schemaVersion,2);assert.equal(labels.type,'FeatureCollection');assert.equal(labels.displayOnly,true);
 assert.equal(labels.mapVersion,index.version);assert.equal(labels.sourceSha256,index.sourceSha256);
 assert.equal(labels.municipalitiesSha256,index.municipalitiesSha256);
 assert.equal(labels.namedNodesSha256,'5c9193a72d4327e133f86d9c2625a4caeae3d21ec71d2575a3128b1d97931ecc');
 assert.equal(labels.version,'20261121-map-labels-v1-367af069d58c-5c9193a72d43');
 assert.equal(labels.count,7486);assert.deepEqual(labels.counts,{city:3155,district:23,neighborhood:4308});
 assert.equal(labels.features.length,7486);assert.equal(labels.towns.length,3155);
 const expected=locations.filter(location=>['city','district','neighborhood'].includes(location.kind)).map(location=>location.id).sort();
 assert.deepEqual(labels.features.map(feature=>feature.id),expected);
 const identifiers=new Set();
 for(const feature of labels.features){
  const location=getLocation(feature.id);assert.ok(location);assert.ok(!identifiers.has(feature.id));identifiers.add(feature.id);
  assert.equal(feature.type,'Feature');assert.equal(feature.geometry.type,'Point');assert.equal(feature.geometry.coordinates.length,2);
  assert.ok(feature.geometry.coordinates.every(Number.isFinite));
  assert.deepEqual(feature.properties.id,feature.id);assert.equal(feature.properties.city,location.city);
  assert.equal(feature.properties.kind,location.kind);assert.equal(feature.properties.name,location.kind==='city'?location.city:location.kind==='district'?location.district+' kerület':location.name);
  const {minZoom,maxZoom,diameterAtZoom0}=feature.properties;
  assert.ok(Number.isFinite(diameterAtZoom0)&&diameterAtZoom0>0,feature.id+' needs a positive projected original-boundary circle diameter');
  assert.ok(['top','bottom','left','right'].includes(feature.properties.textAnchor),feature.id+' needs one fixed offline text anchor');
  assert.equal(typeof feature.properties.collisionRelaxed,'boolean',feature.id+' explicitly records whether collision fallback was needed');
  assert.ok(Number.isFinite(minZoom)&&Number.isFinite(maxZoom));
  if(minZoom===21)assert.equal(maxZoom,21,'Unplaced labels use an explicitly empty sentinel band');
  else{
   assert.ok(minZoom>=6&&maxZoom<=20.5&&maxZoom-minZoom>=2,feature.id+' must have a lasting supported scale band');
   assert.ok(Number.isInteger(minZoom*2)&&Number.isInteger(maxZoom*2),'Scale bounds are quantized to half zooms');
  }
  assert.ok(Number.isInteger(feature.properties.priority)&&feature.properties.priority>=0);
  assert.ok(['osm_name_point','verified_interior','verified_central_neighborhood'].includes(feature.properties.anchorSource));
  assert.ok(!Object.hasOwn(feature,'bbox')&&!Object.hasOwn(feature.properties,'geometry'));
 }
 assert.ok(labelBytes.length<=4*1024*1024,'A point-only label registry is bounded independently of country polygon size');
 assert.ok(gzipSync(labelBytes).length<=640*1024,'The initial public labels compress below640KiB');
 assert.match(labels.sourceNotice,/not a live OpenFreeMap inventory/);
 assert.match(labels.sourceNotice,/unchanged full MySQL boundaries/);
});

test('each canonical neighborhood label lies inside both its original and displayed outline',()=>{
 const display=new Map(allChunks.flatMap(chunk=>chunk.collection.features.map(feature=>[feature.id,feature])));
 let sourcePoints=0,interiorPoints=0;
 for(const feature of labels.features.filter(feature=>feature.properties.kind==='neighborhood')){
  const point=feature.geometry.coordinates;
  assert.equal(feature.properties.boundaryId,feature.id);
  assert.ok(pointInGeometry(point,original.get(feature.id).geometry),feature.id+' label escaped the original boundary');
  assert.ok(pointInGeometry(point,display.get(feature.id).geometry),feature.id+' label escaped the simplified boundary');
  if(feature.properties.anchorSource==='osm_name_point')sourcePoints++;else interiorPoints++;
 }
 assert.ok(sourcePoints>1000,'The registry must meaningfully reuse the pinned real OSM locality name points');
 assert.ok(interiorPoints>0,'Missing/unsuitable name points must still get safe canonical labels');
});

test('Budapest district aliases share a single boundary, point, projected circle and visibility band',()=>{
 const points=new Map(labels.features.map(feature=>[feature.id,feature]));
 assert.equal(Object.keys(labels.districtBoundaries).length,23);
 for(let number=1;number<=23;number++){
  const districtId=`district:Budapest:${number}`,boundaryId=labels.districtBoundaries[districtId];
  const district=points.get(districtId),neighborhood=points.get(boundaryId);
  assert.equal(district.properties.kind,'district');assert.equal(neighborhood.properties.kind,'neighborhood');
  assert.equal(neighborhood.properties.city,'Budapest');assert.equal(district.properties.boundaryId,boundaryId);
  assert.deepEqual(district.geometry,neighborhood.geometry,'Equivalent names must not create duplicated displaced labels');
  for(const key of ['diameterAtZoom0','minZoom','maxZoom','textAnchor','collisionRelaxed'])assert.equal(district.properties[key],neighborhood.properties[key],'Equivalent canonical names share '+key);
 }
});

test('projected scale bands retain semantic priorities while separating wide areas from tiny neighborhoods',()=>{
 const points=new Map(labels.features.map(feature=>[feature.id,feature]));
 for(const city of ['Debrecen','Szeged','Győr','Miskolc','Pécs','Sopron','Érd']){
  assert.ok(points.get('city:'+city).properties.priority<points.get('city:Aba').properties.priority);
 }
 for(const name of ['Belváros','Nagyerdő','Újkert']){
  const feature=labels.features.find(item=>item.properties.city==='Debrecen'&&item.properties.name===name);assert.ok(feature);
  const rawMin=Math.ceil(Math.log2(110/feature.properties.diameterAtZoom0)*2-1e-10)/2;
  assert.ok(rawMin>=11&&rawMin<=13,name+' is a real city-scale quarter');
  assert.ok(feature.properties.minZoom>=rawMin&&feature.properties.minZoom<21,name+' cannot appear before its original geometry is large enough');
 }
 const gardens=points.get('neighborhood:de94714f4ca845d9a750ec34');
 assert.equal(gardens.properties.name,'City Gardens lakópark');
 assert.ok(gardens.properties.minZoom>=14.5&&gardens.properties.maxZoom-gardens.properties.minZoom>=2,'The tiny development needs a close view and retains a usable band');
 assert.ok(gardens.properties.diameterAtZoom0*2**12<20,'City Gardens is still only a few pixels wide at a city overview');
 const bounds=index.focus['city:Debrecen'];
 for(const zoom of [10,12]){
  assert.ok(!chooseVisiblePlaceLabels(labels.features,bounds,zoom).some(feature=>feature.id===gardens.id),'City Gardens must be hidden in the Debrecen-wide view at zoom '+zoom);
  assert.ok(!chooseVisiblePlaceLabels(labels.features,bounds,zoom,[gardens.id]).some(feature=>feature.id===gardens.id),'Selection cannot override the tiny-region scale band');
 }
 const city=points.get('city:Debrecen');
 assert.ok(city.properties.minZoom<gardens.properties.minZoom,'The municipality becomes useful before its tiny development');
 for(const name of ['Buda','Pest']){
  const feature=labels.features.find(item=>item.properties.city==='Budapest'&&item.properties.name===name);
  assert.ok(feature.properties.minZoom<gardens.properties.minZoom,'The large Budapest division is not assigned the tiny-area threshold');
 }
});

test('every sufficiently sized label remains reachable within projected-size bounds and a lasting half-open band',()=>{
 const policy=labels.visibilityPolicy;
 for(const [key,value]of Object.entries({version:'20261203-projected-scale-bands-v1',projection:'web-mercator',tileSize:512,zoomStep:.5,
  minVisibleZoomSpan:2,maxMapZoom:20.5,minCityDiameterPx:40,minAreaDiameterPx:110,maxDiameterPx:1800,minZoom:6,maxZoom:20.5,unplacedZoom:21}))assert.equal(policy[key],value,key);
 for(const feature of labels.features){
  const p=feature.properties;
  const minimum=p.kind==='city'?policy.minCityDiameterPx:policy.minAreaDiameterPx;
  const rawMin=Math.max(policy.minZoom,Math.ceil(Math.log2(minimum/p.diameterAtZoom0)*2-1e-10)/2);
  const rawMax=Math.min(policy.maxZoom,Math.floor(Math.log2(policy.maxDiameterPx/p.diameterAtZoom0)*2+1e-10)/2);
  if(rawMax-rawMin<policy.minVisibleZoomSpan){
   assert.equal(p.minZoom,21,feature.id+' has too little supported zoom range for a full visibility band');
   assert.equal(p.maxZoom,21);continue;
  }
  assert.ok(p.maxZoom-p.minZoom>=policy.minVisibleZoomSpan,feature.id+' cannot be omitted merely because its name is crowded');
  assert.ok(p.diameterAtZoom0*2**p.minZoom>=minimum-1e-7,feature.id+' begins before its original region reaches the required screen diameter');
  assert.ok(p.diameterAtZoom0*2**p.maxZoom<=policy.maxDiameterPx+1e-7,feature.id+' outlives its maximum useful screen diameter');
  for(const zoom of [p.minZoom,p.maxZoom-.125])assert.ok(chooseVisiblePlaceLabels([feature],[16,45.5,23.1,48.8],zoom).some(item=>item.id===feature.id),'A placed label is reachable within its own band');
  assert.deepEqual(chooseVisiblePlaceLabels([feature],[16,45.5,23.1,48.8],p.maxZoom,[feature.id]),[],'Even a selected label leaves at its exclusive upper bound');
 }
});

test('every projected circle is consistent with all original boundary vertices instead of simplified bounds',async()=>{
 const municipalities=JSON.parse(gunzipSync(await readFile(new URL('data/neighborhoods/sources/country-osm/municipalities.geojson.gz',root))));
 const towns=new Map();
 for(const feature of municipalities.features){
  const name=feature.properties.name,previous=towns.get(name);
  if(!previous||geometryArea(feature.geometry)>geometryArea(previous.geometry))towns.set(name,feature);
 }
 const projectedBounds=geometry=>{
  const bounds=[Infinity,Infinity,-Infinity,-Infinity];
  for(const polygon of parts(geometry))for(const ring of polygon)for(const [lon,lat]of ring){
   const x=(lon+180)/360,y=(1-Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))/Math.PI)/2;
   bounds[0]=Math.min(bounds[0],x);bounds[1]=Math.min(bounds[1],y);bounds[2]=Math.max(bounds[2],x);bounds[3]=Math.max(bounds[3],y);
  }
  return bounds;
 };
 const boundsById=new Map();
 for(const feature of labels.features){
  const p=feature.properties,boundary=p.boundaryId;
  if(!boundsById.has(boundary)){
   const geometry=p.kind==='city'?towns.get(p.city)?.geometry:original.get(boundary)?.geometry;assert.ok(geometry,boundary);
   boundsById.set(boundary,projectedBounds(geometry));
  }
  const [west,south,east,north]=boundsById.get(boundary),width=(east-west)*512,height=(north-south)*512,diameter=p.diameterAtZoom0;
  assert.ok(diameter+1e-8>=Math.max(width,height),feature.id+' circle cannot be narrower than its original projected extent');
  assert.ok(diameter<=Math.hypot(width,height)+1e-8,feature.id+' minimum circle cannot exceed the circle around the original extent');
 }
 assert.equal(boundsById.size,7486-23,'Every canonical boundary is checked while aliases reuse the same circle');
});

test('unplaced bands are explicitly audited without removing any canonical IDs',()=>{
 const audit=labels.visibilityAudit;assert.ok(audit&&Array.isArray(audit.unplaced));
 const boundaries=new Map(labels.features.map(feature=>[feature.properties.boundaryId,feature]));
 const unplaced=[...boundaries.values()].filter(feature=>feature.properties.minZoom===21);
 const unplacedFeatures=labels.features.filter(feature=>feature.properties.minZoom===21);
 assert.equal(audit.boundaryCount,boundaries.size);assert.equal(audit.placedBoundaryCount,boundaries.size-unplaced.length);
 assert.equal(audit.unplacedBoundaryCount,unplaced.length);assert.equal(audit.placedFeatureCount,labels.features.length-unplacedFeatures.length);
 assert.equal(audit.unplacedFeatureCount,unplacedFeatures.length);
 assert.deepEqual(audit.unplaced.map(row=>row.id).sort(),unplacedFeatures.map(feature=>feature.id).sort());
 const points=new Map(labels.features.map(feature=>[feature.id,feature]));
 for(const row of audit.unplaced){
  assert.equal(row.reason,'size-band-shorter-than-minimum','Only geometrically unsupported size bands may remain unplaced');assert.ok(getLocation(row.id));
  assert.equal(row.boundaryId,points.get(row.id).properties.boundaryId);
  assert.equal(points.get(row.id).properties.collisionRelaxed,false,'A size omission is distinct from collision fallback');
 }
 for(const name of ['Belváros','Nagyerdő','Vénkert','Újkert','City Gardens lakópark']){
  const feature=labels.features.find(item=>item.properties.city==='Debrecen'&&item.properties.name===name);assert.ok(feature,name);
  assert.ok(feature.properties.maxZoom-feature.properties.minZoom>=2,name+' must remain available at its supported map scale');
 }
 for(const [id,name]of [['neighborhood:1d2b456c978e01aed7446597','Rákospalota'],['neighborhood:324faa83002a900c38ac0e7e','Alag']]){
  const feature=points.get(id);assert.equal(feature?.properties.name,name);
  assert.ok(feature.properties.maxZoom-feature.properties.minZoom>=2,name+' remains available despite a crowded fixed anchor');
  assert.ok(chooseVisiblePlaceLabels([feature],[16,45.5,23.1,48.8],feature.properties.minZoom).some(item=>item.id===id),name+' has an eligible map band');
 }
 assert.equal(audit.unplacedFeatureCount,3,'Only the three pinned geometries too small for a full zoom band remain unplaced');
 assert.ok(audit.unplacedBoundaryCount<audit.boundaryCount*.05,'At least95% of canonical boundaries retain a supported map band');
 assert.ok(unplacedFeatures.filter(feature=>feature.properties.kind==='neighborhood').length<canonical.length*.05,'Tiny or crowded exceptions cannot consume a substantial share of neighborhood map labels');
});

test('collision fallback is bounded and audited while preserving usable fixed bands',()=>{
 const audit=labels.visibilityAudit,relaxed=labels.features.filter(feature=>feature.properties.collisionRelaxed);
 assert.ok(Array.isArray(audit.relaxed));assert.equal(audit.relaxedFeatureCount,relaxed.length);
 assert.equal(audit.relaxedBoundaryCount,new Set(relaxed.map(feature=>feature.properties.boundaryId)).size);
 assert.deepEqual(audit.relaxed.map(row=>row.id),relaxed.map(feature=>feature.id).sort(),'Every fallback identity has one deterministic audit row');
 const points=new Map(relaxed.map(feature=>[feature.id,feature]));
 for(const row of audit.relaxed){
  const feature=points.get(row.id);assert.ok(feature);
  for(const key of ['boundaryId','name','city','kind','minZoom','maxZoom','textAnchor'])assert.equal(row[key],feature.properties[key],'Fallback audit retains '+key);
  assert.ok(Number.isInteger(row.conflictCohortPairs)&&row.conflictCohortPairs>0,'An overlap exception records the conflicts in its chosen window');
  assert.ok(Number.isFinite(row.overlapAreaPx2)&&row.overlapAreaPx2>=0,'The overlap cost is a finite projected screen area');
  assert.ok(feature.properties.maxZoom-feature.properties.minZoom>=2,'Fallback never trades away the minimum usable zoom span');
 }
 assert.ok(audit.relaxedBoundaryCount<=audit.placedBoundaryCount*.05,'At least95% of placed boundaries retain a collision-clean schedule');
 assert.ok(audit.relaxedFeatureCount<=audit.placedFeatureCount*.05,'Collision fallback remains limited to a small minority of map names');
});

test('all selected-town outlines are independently lazy, content-addressed, and retain source topology',async()=>{
 const municipal=JSON.parse(gunzipSync(await readFile(new URL('data/neighborhoods/sources/country-osm/municipalities.geojson.gz',root))));
 const sources=new Map();
 for(const feature of municipal.features){
  const city=feature.properties.name,previous=sources.get(city);
  if(!previous||geometryArea(feature.geometry)>geometryArea(previous.geometry))sources.set(city,feature);
 }
 const points=new Map(labels.features.filter(feature=>feature.properties.kind==='city').map(feature=>[feature.id,feature]));
 let bytes=0,compressed=0;
 for(const town of labels.towns){
  assert.match(town.id,/^city:/);assert.match(town.file,/^town-[a-f0-9]{20}\.json$/);
  const content=await readFile(new URL(town.file,directory)),feature=JSON.parse(content),location=getLocation(town.id);
  assert.equal(town.file,`town-${createHash('sha256').update(content).digest('hex').slice(0,20)}.json`);
  assert.equal(location.kind,'city');assert.equal(feature.type,'Feature');assert.equal(feature.id,town.id);
  assert.equal(feature.version,labels.version);assert.equal(feature.mapVersion,index.version);
  assert.deepEqual(town.bounds,index.focus[town.id]);assert.deepEqual(feature.bbox,town.bounds);
  assert.deepEqual(feature.properties,{id:town.id,city:location.city,name:location.city,label:location.city});
  assert.deepEqual(topology(feature.geometry),topology(sources.get(location.city).geometry));
  assert.ok(content.length<=2*1024*1024);
  const point=points.get(town.id).geometry.coordinates;
  assert.ok(pointInGeometry(point,feature.geometry),town.id+' label escaped its displayed municipality');
  assert.ok(pointInGeometry(point,sources.get(location.city).geometry),town.id+' label escaped its original municipality');
  bytes+=content.length;compressed+=gzipSync(content).length;
 }
 assert.ok(bytes<16*1024*1024,'Selected-town geometry stays bounded and is never requested countrywide');
 assert.ok(compressed<6*1024*1024);
});

test('coarse national coverage only scopes duplicate base labels and has a small explicit vertex budget',()=>{
 assert.ok(['Polygon','MultiPolygon'].includes(labels.coverage.type));
 const coordinates=parts(labels.coverage).flatMap(polygon=>polygon.flat());
 assert.ok(coordinates.length>100&&coordinates.length<=10000);
 for(const city of ['Budapest','Debrecen','Szeged','Győr','Pécs']){
  const point=labels.features.find(feature=>feature.id==='city:'+city).geometry.coordinates;
  assert.ok(pointInGeometry(point,labels.coverage));
 }
 assert.ok(JSON.stringify(labels.coverage).length<250000);
});


test('OSM-labelled anchors retain the pinned name, municipality and exact public point evidence',async()=>{
 const bytes=await readFile(new URL('data/neighborhoods/sources/country-osm/named-nodes.geojson.gz',root));
 assert.equal(createHash('sha256').update(bytes).digest('hex'),labels.namedNodesSha256);
 const collection=JSON.parse(gunzipSync(bytes));
 const key=value=>String(value).toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]/gu,'');
 const evidence=new Set(collection.features.map(feature=>[feature.properties.municipality,key(feature.properties.name),JSON.stringify(feature.geometry.coordinates)].join('|')));
 for(const feature of labels.features.filter(feature=>feature.properties.kind==='neighborhood'&&feature.properties.anchorSource==='osm_name_point')){
  const p=feature.properties,point=JSON.stringify(feature.geometry.coordinates);
  assert.ok([p.name,...p.aliases||[]].some(name=>evidence.has([p.city,key(name),point].join('|'))),feature.id+' claims a source name point without exact same-city/name evidence');
 }
});
