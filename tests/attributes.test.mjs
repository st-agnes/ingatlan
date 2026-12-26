import fs from 'node:fs/promises';
import vm from 'node:vm';
import {COMMERCIAL_TYPE_OPTIONS,hasRoomParameters,commercialDetailEntries} from '../dist/commercial-attributes.js';
import {attributeCardIllustration} from '../dist/attribute-card-art.js';
import {LAND_TYPE_OPTIONS,LAND_POSITION_OPTIONS,LAND_ZONE_OPTIONS,LAND_UTILITY_OPTIONS,landDetailEntries} from '../dist/land-attributes.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONDITION_OPTIONS,BUILDING_OPTIONS,CONSTRUCTION_AGE_OPTIONS,VIEW_OPTIONS,CEILING_HEIGHT_OPTIONS,FLOOR_OPTIONS,HEATING_OPTIONS,PARKING_OPTIONS,
  normalizeCondition,normalizeHeating,normalizeBuilding,normalizePropertyAttributes,normalizePropertyRooms,roomLabel,normalizeSearchAttributes,normalizeSearchRoomBound,attributesCompatible,CONSTRUCTION_YEAR_MIN,FINANCING_OPTIONS,constructionYearNow,normalizeConstructionYear,constructionAgeForProperty,constructionYearLabel
} from '../dist/attributes.js';

import {ENERGY_RATINGS,ENERGY_SLIDER_OPTIONS,ENERGY_EMPTY_BACKGROUND,energyIndex,energySliderIndex,knownEnergyRating,meetsEnergyMinimum} from '../dist/energy-rating.js';

const completeProperty=value=>({type:'Lakás',condition:'Jó',floor:0,buildingFloors:12,...value});

const property = {condition:'Jó',building:'Tégla',constructionAge:'10–30 év közötti',view:'Kertre néző',ceilingHeight:'3 m alatti',floor:3};
const search = {conditions:['Jó','Átlagos'],buildings:['Panel','Tégla'],constructionAges:['10–30 év közötti','31–40 év közötti'],views:['Kertre néző','Panorámás'],ceilingHeight:'3 m alatti',floors:[0,3]};

test('search room writes require whole positive bounds and legacy reads ceil without changing property half rooms',()=>{
  for(const value of [null,undefined,'',' '])assert.equal(normalizeSearchRoomBound(value,{strict:true}),null);
  for(const value of [1,2,'3'])assert.equal(normalizeSearchRoomBound(value,{strict:true}),Number(value));
  for(const value of [0,-1,.5,2.5,'1.5',false,true,NaN,Infinity,'invalid'])assert.throws(()=>normalizeSearchRoomBound(value,{strict:true}),/pozitív egész/);
  assert.deepEqual([normalizeSearchAttributes({minRooms:1.5,maxRooms:'4.5'}).minRooms,normalizeSearchAttributes({minRooms:1.5,maxRooms:'4.5'}).maxRooms],[2,5]);
  assert.equal(normalizePropertyRooms({rooms:2.5}).rooms,2.5);
});

test('attribute choices cover every requested category and the floor buckets include basement and ground level',()=>{
  assert.deepEqual(CONDITION_OPTIONS,['Felújítandó','Átlagos','Jó','Új/felújított']);
  assert.equal(BUILDING_OPTIONS.length,12);assert.equal(CONSTRUCTION_AGE_OPTIONS.length,5);
  assert.equal(VIEW_OPTIONS.length,4);assert.equal(CEILING_HEIGHT_OPTIONS.length,2);
  assert.deepEqual(FLOOR_OPTIONS.map(option=>option.value),[-1,0,0.5,1,2,3,4,5,6,7,8]);
  assert.equal(FLOOR_OPTIONS.at(-1).label,'8 vagy afölötti');
});

test('legacy known condition labels normalize while unknown old text is retained on reads',()=>{
  for(const value of ['Felújított','Újszerű','Új építésű',' új/felújított '])assert.equal(normalizeCondition(value),'Új/felújított');
  assert.equal(normalizeCondition('Jó állapotú'),'Jó');assert.equal(normalizeBuilding(' tégla '),'Tégla');
  assert.equal(normalizeCondition('Régi egyedi állapot'),'Régi egyedi állapot');
  assert.equal(normalizeBuilding('Régi egyedi falazat'),'Régi egyedi falazat');
  assert.equal(attributesCompatible({condition:'Régi egyedi állapot'},{conditions:['Jó']}),false);
  assert.equal(attributesCompatible({condition:'Felújított'},{conditions:['Új/felújított']}),true);
});

test('each selected category uses OR while different categories all have to match',()=>{
  assert.equal(attributesCompatible(property,search),true);
  for(const [field,value] of [['condition','Felújítandó'],['building','Fa'],['constructionAge','Több mint 50 éves'],['view','Utcai'],['ceilingHeight','3 m feletti'],['floor',1]]) {
    assert.equal(attributesCompatible({...property,[field]:value},search),false,field);
  }
  assert.equal(attributesCompatible({...property,condition:'Átlagos',building:'Panel',view:'Panorámás'},search),true);
});

test('unselected filters accept old incomplete property data, but selected ones require known values',()=>{
  assert.equal(attributesCompatible({},{}),true);
  assert.equal(attributesCompatible({},{conditions:[],buildings:[],constructionAges:[],views:[],ceilingHeight:'',floors:[]}),true);
  for(const [field,value] of [['conditions',['Jó']],['buildings',['Tégla']],['constructionAges',['10 évnél fiatalabb']],['views',['Utcai']],['ceilingHeight','3 m alatti'],['floors',[0]]]) {
    assert.equal(attributesCompatible({}, {[field]:value}),false,field);
  }
});

test('floor buckets preserve zero, reject unknown floors and include every floor at or above eight',()=>{
  for(const selected of [8,9,10,11])for(const floor of [8,9,10,11,12,20,200])assert.equal(attributesCompatible({floor},{floors:[selected]}),true);
  for(const floor of [null,undefined,-2,0,7])assert.equal(attributesCompatible({floor},{floors:[11]}),false);
  assert.equal(attributesCompatible({floor:0},{floors:[0]}),true);
  assert.equal(attributesCompatible({floor:-1},{floors:[-1]}),true);
  assert.equal(attributesCompatible({floor:null},{floors:[0]}),false);
});

test('normalizers deduplicate selections, canonicalize aliases, preserve unrelated fields and never mutate inputs',()=>{
  const input={id:'same-id',conditions:['Jó állapotú','Jó','Felújított'],buildings:['panel','Panel'],constructionAges:['10 évnél fiatalabb'],views:['Udvari','Udvari'],floors:['0',0,'11']};
  const before=structuredClone(input),result=normalizeSearchAttributes(input,{strict:true});
  assert.deepEqual(input,before);assert.equal(result.id,'same-id');
  assert.deepEqual(result.conditions,['Jó','Új/felújított']);assert.deepEqual(result.buildings,['Panel']);
  assert.deepEqual(result.views,['Udvari']);assert.deepEqual(result.floors,[0,8]);
  assert.equal(normalizeSearchAttributes({condition:'Bármilyen'}).conditions.length,0);
});

test('optional booleans distinguish unknown from explicit no and text fields retain their meaning',()=>{
  const blank=normalizePropertyAttributes({title:'Kept'});
  assert.equal(blank.title,'Kept');assert.equal(blank.floor,null);assert.equal(blank.condition,'');assert.equal(blank.building,'');
  assert.deepEqual([blank.insulated,blank.airConditioning,blank.solarPanels],[null,null,null]);
  const value=normalizePropertyAttributes(completeProperty({insulated:'false',airConditioning:'true',solarPanels:false,heatingType:' Hőszivattyú ',energyRating:'BB',parkingTypes:['Garázs'],floor:0}),{strict:true});
  assert.deepEqual([value.insulated,value.airConditioning,value.solarPanels],[false,true,false]);
  assert.equal(value.heatingType,'Hőszivattyú');assert.equal(value.energyRating,'BB');assert.equal(value.floor,0);
  assert.throws(()=>normalizePropertyAttributes(completeProperty({floor:' '}),{strict:true}),/emelet.*kötelező/);
});

test('strict writes reject unknown options, malformed arrays, invalid floors and oversized or contact-bearing extras',()=>{
  for(const value of [{condition:'Ismeretlen'},{building:'Titkos falazat'},{view:'Bármerre'},{constructionAge:'2000'},{ceilingHeight:'3 méter'},{floor:1.5},{floor:201},{insulated:'maybe'},{heatingType:'x'.repeat(81)},{energyRating:'x'.repeat(21)},{parkingType:'x'.repeat(81)},{heatingType:'anna@example.hu'}]) {
    assert.throws(()=>normalizePropertyAttributes(completeProperty(value),{strict:true}),undefined,JSON.stringify(value));
  }
  for(const value of [{conditions:'Jó'},{buildings:['Ismeretlen']},{constructionAges:['Új']},{views:['A házra']},{ceilingHeight:'magas'},{floors:[null]},{floors:[12]},{floors:[' ']}]) {
    assert.throws(()=>normalizeSearchAttributes(value,{strict:true}),undefined,JSON.stringify(value));
  }
  const previous={condition:'Régi egyedi állapot',building:'Régi egyedi falazat'};
  assert.throws(()=>normalizePropertyAttributes(completeProperty(previous),{strict:true,previous}),/Érvénytelen/);
  assert.equal(normalizePropertyAttributes(completeProperty({...previous,condition:'Jó'}),{strict:true,previous}).building,previous.building);
  assert.throws(()=>normalizePropertyAttributes(completeProperty({...previous,condition:'Más ismeretlen'}),{strict:true,previous}),/Érvénytelen/);
});


test('strict malformed selections cannot silently clear filters or reinterpret booleans as floors',()=>{
  for(const field of ['conditions','buildings','constructionAges','views']) {
    for(const element of ['',null,undefined,'   ']) {
      assert.throws(()=>normalizeSearchAttributes({[field]:[element]},{strict:true}),/Érvénytelen/,`${field}: blank element`);
    }
  }
  assert.throws(()=>normalizeSearchAttributes({conditions:['Jó','']},{strict:true}),/Érvénytelen/,'a valid choice must not hide a malformed element');
  for(const floor of [false,true]) {
    assert.throws(()=>normalizePropertyAttributes(completeProperty({floor}),{strict:true}),/emelet|magasföldszint/);
    assert.throws(()=>normalizeSearchAttributes({floors:[floor]},{strict:true}),/Érvénytelen/);
    assert.throws(()=>normalizeSearchAttributes({floors:[0,floor]},{strict:true}),/Érvénytelen/);
    assert.equal(normalizePropertyAttributes({floor}).floor,null,'a malformed stored boolean is not ground or first floor');
  }
  assert.deepEqual(normalizeSearchAttributes({conditions:[],buildings:null,constructionAges:[],views:[],floors:[]},{strict:true}).conditions,[],'an explicitly empty category remains a valid clear operation');
  assert.deepEqual(normalizeSearchAttributes({floors:['0','1']},{strict:true}).floors,[0,1],'numeric form values still represent valid floors');
});


test('new lower basement values are rejected while unchanged legacy floors remain editable',()=>{
  assert.throws(()=>normalizePropertyAttributes(completeProperty({floor:-2}),{strict:true}),/emelet|magasföldszint/);
  assert.throws(()=>normalizePropertyAttributes(completeProperty({floor:-5}),{strict:true}),/emelet|magasföldszint/);
  assert.equal(normalizePropertyAttributes({floor:-2}).floor,-2,'reading old rows does not rewrite their stored floor');
  assert.equal(normalizePropertyAttributes(completeProperty({floor:'-2'}),{strict:true,previous:{floor:-2}}).floor,-2,'an unrelated local edit can retain its exact old floor');
  assert.throws(()=>normalizePropertyAttributes(completeProperty({floor:-3}),{strict:true,previous:{floor:-2}}),/emelet|magasföldszint/);
  assert.equal(normalizePropertyAttributes(completeProperty({floor:-2}),{strict:true,allowLegacyUnknown:true}).floor,-2,'API updates can relay the old floor for authoritative server comparison');
  assert.equal(normalizePropertyAttributes(completeProperty({floor:-1}),{strict:true}).floor,-1);
  assert.equal(normalizePropertyAttributes(completeProperty({floor:12}),{strict:true}).floor,12);
});

test('explicit whole and half room counts preserve their composition and weighted total',()=>{
 const input={wholeRooms:'2',halfRooms:'3',rooms:'3.5',title:'Megmarad'};
 const value=normalizePropertyRooms(input,{strict:true});
 assert.deepEqual([value.wholeRooms,value.halfRooms,value.rooms],[2,3,3.5]);
 assert.equal(roomLabel(value),'2 egész + 3 fél szoba');
 assert.equal(roomLabel({wholeRooms:0,halfRooms:2}),'2 fél szoba');
 assert.equal(roomLabel({wholeRooms:3,halfRooms:0}),'3 szoba');
 assert.equal(input.wholeRooms,'2');
 assert.deepEqual([normalizePropertyRooms({halfRooms:1},{strict:true}).wholeRooms,normalizePropertyRooms({halfRooms:1},{strict:true}).rooms],[0,0.5]);
 for(const invalid of [{wholeRooms:-1,halfRooms:2},{wholeRooms:1.5},{halfRooms:true},{wholeRooms:0,halfRooms:0},{halfRooms:1001},{wholeRooms:1000,halfRooms:1},{wholeRooms:2,halfRooms:3,rooms:4},{wholeRooms:2,rooms:-1}])assert.throws(()=>normalizePropertyRooms(invalid,{strict:true}),undefined,JSON.stringify(invalid));
 assert.equal(normalizePropertyRooms({wholeRooms:2,halfRooms:3,rooms:0},{strict:true}).rooms,3.5);
});

test('legacy room totals derive only exact half steps and retain an existing explicit composition',()=>{
 for(const [rooms,whole,half] of [[3,3,0],[2.5,2,1],[0.5,0,1]])assert.deepEqual(Object.values(normalizePropertyRooms({rooms})),[rooms,whole,half]);
 const arbitrary=normalizePropertyRooms({rooms:3.2});
 assert.deepEqual([arbitrary.rooms,arbitrary.wholeRooms,arbitrary.halfRooms],[3.2,null,null]);
 assert.equal(roomLabel(arbitrary),'3,2 szoba');
 const previous={rooms:3.5,wholeRooms:2,halfRooms:3};
 const retained=normalizePropertyRooms({rooms:3.5},{strict:true,previous});
 assert.deepEqual([retained.wholeRooms,retained.halfRooms],[2,3]);
 assert.deepEqual([normalizePropertyRooms({rooms:4},{strict:true,previous}).wholeRooms,normalizePropertyRooms({rooms:4},{strict:true,previous}).halfRooms],[4,0]);
});

test('heating selections share canonical options and filter primary heating without confusing unknown with none',()=>{
 assert.equal(HEATING_OPTIONS.length,13);assert.ok(HEATING_OPTIONS.includes('Nincs fűtés'));
 const value=normalizePropertyAttributes(completeProperty({heatingType:'hőszivattyú',secondaryHeatingType:'klíma'}),{strict:true});
 assert.equal(value.heatingType,'Hőszivattyú');assert.equal(Object.hasOwn(value,'secondaryHeatingType'),false);
 const old={heatingType:'Hőszivattyú és padlófűtés'};
 assert.equal(normalizePropertyAttributes(old).heatingType,old.heatingType);
 assert.equal(normalizePropertyAttributes(completeProperty(old),{strict:true,previous:old}).heatingType,old.heatingType);
 assert.throws(()=>normalizePropertyAttributes(completeProperty(old),{strict:true}),/Érvénytelen/);
 assert.equal(Object.hasOwn(normalizePropertyAttributes(completeProperty({secondaryHeatingType:'Régi egyedi'}),{strict:true}),'secondaryHeatingType'),false);
 assert.deepEqual(normalizeSearchAttributes({heatingTypes:['klíma','Klíma','Hőszivattyú']},{strict:true}).heatingTypes,['Fűtő klíma','Hőszivattyú']);
 assert.equal(attributesCompatible(value,{heatingTypes:['Hőszivattyú','Nincs fűtés']}),true);
 assert.equal(attributesCompatible(value,{heatingTypes:['Klíma']}),false,'supplementary heating does not satisfy a primary-heating filter');
 assert.equal(attributesCompatible({},{heatingTypes:['Nincs fűtés']}),false);
 assert.equal(attributesCompatible({heatingType:'Nincs fűtés'},{heatingTypes:['Nincs fűtés']}),true);
 for(const heatingTypes of ['Klíma',[''],[null],['Ismeretlen']])assert.throws(()=>normalizeSearchAttributes({heatingTypes},{strict:true}));
});

test('multiple parking choices deduplicate, clear explicitly and preserve a legacy description as one choice',()=>{
 assert.equal(PARKING_OPTIONS.length,7);
 const value=normalizePropertyAttributes(completeProperty({parkingTypes:['Garázs','Utcai parkolás','Garázs']}),{strict:true});
 assert.deepEqual(value.parkingTypes,['Garázs','Utcai parkolás']);assert.equal(value.parkingType,'Garázs, Utcai parkolás');
 assert.deepEqual(normalizePropertyAttributes(completeProperty({parkingType:value.parkingType}),{strict:true,previous:value}).parkingTypes,value.parkingTypes,'old clients retain a known existing multi-selection');
 assert.deepEqual(normalizePropertyAttributes(completeProperty({parkingType:'Garázs',parkingTypes:[]}),{strict:true}).parkingTypes,[]);
 const old={parkingType:'Saját garázs, kapubeállóval'};
 const read=normalizePropertyAttributes(old);assert.deepEqual(read.parkingTypes,[old.parkingType]);
 assert.deepEqual(normalizePropertyAttributes(completeProperty({...read,condition:'Jó',floor:0,buildingFloors:3}),{strict:true,previous:read}).parkingTypes,[old.parkingType]);
 assert.throws(()=>normalizePropertyAttributes(completeProperty(old),{strict:true}),/Érvénytelen/);
 for(const parkingTypes of ['Garázs',[''],[null],['Ismeretlen'],Array(21).fill('Garázs')])assert.throws(()=>normalizePropertyAttributes(completeProperty({parkingTypes}),{strict:true}));
});

test('house saves clear irrelevant floor constraints while old rows remain readable',()=>{
 const property={type:'Ház',floor:3,balcony:true,elevator:true};
 assert.equal(normalizePropertyAttributes(property).floor,3);
 assert.equal(normalizePropertyAttributes(completeProperty({...property,floor:'invalid'}),{strict:true}).floor,null);
 const search={type:'Ház',floors:[3],balcony:true,elevator:true};
 assert.deepEqual(normalizeSearchAttributes(search).floors,[3]);
 const saved=normalizeSearchAttributes(search,{strict:true});
 assert.deepEqual([saved.floors,saved.balcony,saved.elevator],[[],false,false]);
 assert.equal(attributesCompatible({type:'Ház',floor:null},search),true);
});

test('building height is required where relevant, bounded and consistent with a known property floor',()=>{
 const p=normalizePropertyAttributes(completeProperty({type:'Lakás',floor:'0',buildingFloors:'0',privateGarden:false,sharedGarden:'true'}),{strict:true});
 assert.equal(p.floor,0);assert.equal(p.buildingFloors,0);assert.equal(p.privateGarden,false);assert.equal(Object.hasOwn(p,'sharedGarden'),false);
 for(const buildingFloors of [true,-1,1.5,201,'invalid'])assert.throws(()=>normalizePropertyAttributes(completeProperty({type:'Lakás',buildingFloors}),{strict:true}),/épület/);
 assert.throws(()=>normalizePropertyAttributes(completeProperty({type:'Lakás',floor:3,buildingFloors:2}),{strict:true}),/magasabb/);
 assert.throws(()=>normalizePropertyAttributes({type:'Lakás',condition:'Jó',floor:3},{strict:true}),/épület.*kötelező/);
 assert.equal(normalizePropertyAttributes(completeProperty({type:'Lakás',floor:-1,buildingFloors:0}),{strict:true}).buildingFloors,0);
 assert.equal(normalizePropertyAttributes(completeProperty({type:'Ház',floor:8,buildingFloors:3,privateGarden:true,sharedGarden:true}),{strict:true}).buildingFloors,null);
});

test('search amenities retain a private garden and ignore the retired shared garden option',()=>{
 const empty=normalizeSearchAttributes({type:'Lakás'});
 for(const key of ['excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'])assert.equal(empty[key],false,key);assert.equal(Object.hasOwn(empty,'sharedGarden'),false);
 const p=normalizePropertyAttributes({type:'Lakás',privateGarden:true,sharedGarden:false});
 assert.equal(attributesCompatible(p,{type:'Lakás',privateGarden:true}),true);
 assert.equal(attributesCompatible(p,{type:'Lakás',sharedGarden:true}),true);
 assert.equal(Object.hasOwn(normalizeSearchAttributes({type:'Lakás',sharedGarden:true},{strict:true}),'sharedGarden'),false);
 assert.equal(Object.hasOwn(normalizePropertyAttributes(completeProperty({type:'Lakás',sharedGarden:true}),{strict:true}),'sharedGarden'),false);
 assert.equal(attributesCompatible({type:'Lakás'},{type:'Lakás',privateGarden:true}),false);
 for(const type of ['Ház','Telek','Iroda']){
  const property=normalizePropertyAttributes({type,privateGarden:true,sharedGarden:false});
  assert.deepEqual([property.privateGarden,property.sharedGarden],[null,undefined]);
  const search=normalizeSearchAttributes({type,privateGarden:true,sharedGarden:true,airConditioning:true,excludeTopFloor:true,excludeGroundFloorAndBelow:true});
  assert.deepEqual([search.privateGarden,search.sharedGarden],[false,undefined]);assert.equal(search.airConditioning,type!=='Telek');
  if(type==='Ház')assert.deepEqual([search.excludeTopFloor,search.excludeGroundFloorAndBelow],[false,false]);
 }
});

test('exact attribute compatibility requires known non-top and above-ground facts when requested',()=>{
 const search={type:'Lakás',excludeTopFloor:true,excludeGroundFloorAndBelow:true,airConditioning:true};
 assert.equal(attributesCompatible({type:'Lakás',floor:2,buildingFloors:3,airConditioning:true},search),true);
 for(const p of [{floor:3,buildingFloors:3},{floor:0,buildingFloors:3},{floor:-1,buildingFloors:3},{floor:2},{buildingFloors:3}])assert.equal(attributesCompatible({type:'Lakás',airConditioning:true,...p},search),false,JSON.stringify(p));
 assert.equal(attributesCompatible({type:'Lakás',floor:2,buildingFloors:3,airConditioning:null},search),false);
});


test('raised ground and grouped upper floors preserve exact legacy values and top-floor uncertainty',()=>{
 const raised=normalizePropertyAttributes(completeProperty({type:'Lakás',floor:'0.5',buildingFloors:'0'}),{strict:true});
 assert.equal(raised.floor,0.5);assert.equal(raised.floorIsUpperRange,false);
 assert.equal(attributesCompatible(raised,{type:'Lakás',floors:[0.5],excludeGroundFloorAndBelow:true}),true);
 assert.equal(attributesCompatible(raised,{type:'Lakás',excludeTopFloor:true}),false);
 assert.equal(attributesCompatible({...raised,buildingFloors:1},{type:'Lakás',excludeTopFloor:true}),true);
 const range=normalizePropertyAttributes(completeProperty({type:'Lakás',floor:9,floorIsUpperRange:true,buildingFloors:12}),{strict:true});
 assert.equal(attributesCompatible(range,{type:'Lakás',floors:[9]}),true);
 assert.equal(attributesCompatible(range,{type:'Lakás',excludeTopFloor:true}),false);
 assert.equal(normalizePropertyAttributes(completeProperty({floor:12,buildingFloors:12}),{strict:true}).floor,12);
 assert.equal(normalizePropertyAttributes(completeProperty({floor:12}),{strict:true}).floorIsUpperRange,false);
 assert.throws(()=>normalizePropertyAttributes(completeProperty({floor:8,floorIsUpperRange:true}),{strict:true}),/9 vagy/);
 assert.throws(()=>normalizePropertyAttributes(completeProperty({floor:1.5}),{strict:true}),/emelet/);
 assert.deepEqual(normalizeSearchAttributes({floors:[8,9,10,11,0.5]},{strict:true}).floors,[8,0.5]);
 assert.equal(normalizePropertyAttributes(completeProperty({type:'Ház',floor:9,floorIsUpperRange:true}),{strict:true}).floorIsUpperRange,false);
});

test('accepted heating aliases merge overlapping gas names and discard retired secondary metadata',()=>{
 assert.equal(HEATING_OPTIONS.length,13);assert.ok(HEATING_OPTIONS.includes('Pelletkazán'));
 for(const value of ['Gázkazán','Gázcirkó','gázkazán / cirkó'])assert.equal(normalizeHeating(value,{strict:true}),'Gázkazán / cirkó');
 assert.equal(normalizeHeating('Klíma',{strict:true}),'Fűtő klíma');
 assert.equal(normalizeHeating('Vegyes tüzelésű kazán',{strict:true}),'Fa- / vegyes tüzelésű kazán');
 assert.equal(normalizeHeating('Cserépkályha',{strict:true}),'Kályha / cserépkályha');
 assert.equal(Object.hasOwn(normalizePropertyAttributes(completeProperty({secondaryHeatingType:'Klíma'}),{strict:true}),'secondaryHeatingType'),false);
});

test('seller privacy defaults preserve hidden legacy addresses and nullable amenities distinguish absent from unknown',()=>{
 for(const value of [null,false,true]){
  const p=normalizePropertyAttributes(completeProperty({type:'Lakás',balcony:value,airConditioning:value,privateGarden:value,insulated:value,solarPanels:value}),{strict:true});
  for(const key of ['balcony','airConditioning','privateGarden','insulated','solarPanels'])assert.equal(p[key],value,key);
 }
 assert.equal(normalizePropertyAttributes({}).hideStreet,true);assert.equal(normalizePropertyAttributes({}).hideHouseNumber,true);
 const visible=normalizePropertyAttributes(completeProperty({hideStreet:false,hideHouseNumber:false}),{strict:true});assert.equal(visible.hideHouseNumber,false);
 assert.equal(normalizePropertyAttributes(completeProperty({hideStreet:true,hideHouseNumber:false}),{strict:true}).hideHouseNumber,true);
 assert.throws(()=>normalizePropertyAttributes(completeProperty({hideStreet:'invalid'}),{strict:true}),/igen, nem/);
 assert.equal(normalizePropertyAttributes(completeProperty({type:'Ház',balcony:true,isAttic:true}),{strict:true}).balcony,null);
});

test('current energy classes use a worst-to-best slider and never infer a legacy certificate scheme',()=>{
 assert.deepEqual(ENERGY_RATINGS,['I','H','G','F','E','D','C','B','A','A+','A++','A+++']);
 assert.equal(ENERGY_SLIDER_OPTIONS.length,13);assert.equal(ENERGY_SLIDER_OPTIONS[0].label,'Nem adom meg');
 assert.match(ENERGY_EMPTY_BACKGROUND,/repeating-linear-gradient/);assert.equal(ENERGY_SLIDER_OPTIONS[0].background,ENERGY_EMPTY_BACKGROUND);
 assert.notEqual(ENERGY_SLIDER_OPTIONS[0].color,'#ffffff');
 for(const [index,energyRating]of ENERGY_RATINGS.entries()){
  assert.equal(ENERGY_SLIDER_OPTIONS[index+1].background,ENERGY_SLIDER_OPTIONS[index+1].color,'Known certificate classes retain their ordinary color rather than the unspecified pattern');
  assert.equal(energyIndex(energyRating),index);assert.equal(energySliderIndex(energyRating,'2023'),index+1);
  assert.equal(knownEnergyRating({energyRating,energyRatingScheme:'2023'}),index);
  assert.equal(meetsEnergyMinimum({energyRating,energyRatingScheme:'2023'},energyRating),true);
 }
 assert.equal(energySliderIndex('A',''),0);assert.equal(knownEnergyRating({energyRating:'AA'}),-1);
 assert.equal(meetsEnergyMinimum({energyRating:'A+++'},'C'),false);
 assert.equal(normalizePropertyAttributes(completeProperty({energyRating:'AA'}),{strict:true}).energyRating,'AA');
 assert.throws(()=>normalizePropertyAttributes(completeProperty({energyRating:'AA',energyRatingScheme:'2023'}),{strict:true}),/energetikai/);
 assert.throws(()=>normalizeSearchAttributes({minEnergyRating:'AA'},{strict:true}),/energetikai/);
});

test('attic restrictions require an explicit seller fact and are ignored for a whole-house search',()=>{
 for(const [atticPreference,isAttic,expected]of [['only',true,true],['only',false,false],['only',null,false],['exclude',false,true],['exclude',true,false],['exclude',null,false]])
  assert.equal(attributesCompatible({type:'Lakás',isAttic},{type:'Lakás',atticPreference}),expected);
 assert.equal(normalizeSearchAttributes({type:'Ház',atticPreference:'only'},{strict:true}).atticPreference,'');
 assert.throws(()=>normalizeSearchAttributes({atticPreference:'maybe'},{strict:true}),/tetőtéri/);
});

test('an attic choice is an alternative to selected floors while exclusions remain independent',()=>{
 const search={type:'Lakás',floors:[3],atticPreference:'only'};
 for(const property of [{floor:3,isAttic:false},{floor:3,isAttic:null},{floor:7,isAttic:true},{isAttic:true}])assert.equal(attributesCompatible(property,search),true,JSON.stringify(property));
 for(const property of [{floor:2,isAttic:false},{floor:2},{isAttic:null}])assert.equal(attributesCompatible(property,search),false,JSON.stringify(property));
 assert.equal(attributesCompatible({floor:3,isAttic:true},{...search,atticPreference:'exclude'}),false);
 assert.equal(attributesCompatible({floor:3,isAttic:false},{...search,atticPreference:'exclude'}),true);
 assert.equal(attributesCompatible({floor:0,isAttic:true},{...search,excludeGroundFloorAndBelow:true}),false);
 assert.equal(attributesCompatible({floor:7,buildingFloors:7,isAttic:true},{...search,excludeTopFloor:true}),false);
});


test('seller writes require canonical condition and applicable floor facts without changing unknown reads',()=>{
 for(const condition of [undefined,null,'','   '])assert.throws(()=>normalizePropertyAttributes({type:'Ház',condition},{strict:true}),/állapot.*kötelező/);
 for(const type of ['Lakás']){
  for(const floor of [undefined,null,''])assert.throws(()=>normalizePropertyAttributes({type,condition:'Jó',floor,buildingFloors:3},{strict:true}),/emelet.*kötelező/);
  for(const buildingFloors of [undefined,null,''])assert.throws(()=>normalizePropertyAttributes({type,condition:'Jó',floor:0,buildingFloors},{strict:true}),/épület.*kötelező/);
  const ground=normalizePropertyAttributes({type,condition:'Átlagos',floor:0,buildingFloors:0},{strict:true});assert.equal(ground.floor,0);assert.equal(ground.buildingFloors,0);
 }
 for(const type of ['Ház','Telek']){
  const value=normalizePropertyAttributes({type,condition:'Jó',floor:'invalid',buildingFloors:'invalid',floorIsUpperRange:true},{strict:true});
  assert.equal(value.floor,null);assert.equal(value.buildingFloors,null);assert.equal(value.floorIsUpperRange,false);
 }
 const unknown=normalizePropertyAttributes({type:'Lakás'});assert.equal(unknown.condition,'');assert.equal(unknown.floor,null);assert.equal(unknown.buildingFloors,null);
 assert.throws(()=>normalizePropertyAttributes({type:'Lakás',condition:'Régi egyedi állapot',floor:0,buildingFloors:0},{strict:true,allowLegacyUnknown:true}),/Érvénytelen/);
});


test('construction years distinguish unknown, pre-1950, approximate and exact values without a stored age bucket',()=>{
  const year=constructionYearNow();assert.equal(CONSTRUCTION_YEAR_MIN,1950);
  assert.deepEqual(FINANCING_OPTIONS,['Önerő','Főként önerő','Hitel']);
  assert.deepEqual(normalizeConstructionYear({}),{constructionYear:null,constructionYearExact:false});
  assert.equal(constructionYearLabel({constructionYear:null}),'Nincs megadva');
  assert.equal(constructionYearLabel({constructionYear:1950}),'1950 vagy az előtti');
  assert.equal(constructionYearLabel({constructionYear:1987}),'1987 körüli');
  assert.equal(constructionYearLabel({constructionYear:1987,constructionYearExact:true}),'1987');
  assert.deepEqual(normalizeConstructionYear({constructionYear:String(year),constructionYearExact:'true'},{strict:true}),{constructionYear:year,constructionYearExact:true});
  for(const constructionYear of [1949,year+1,1980.5,true,'invalid'])assert.throws(()=>normalizeConstructionYear({constructionYear},{strict:true}),/építés éve/);
  for(const value of [{constructionYear:null,constructionYearExact:true},{constructionYear:1950,constructionYearExact:true},{constructionAge:'10–30 év közötti',constructionYearExact:true}])assert.throws(()=>normalizeConstructionYear(value,{strict:true}),/Pontos évszámot/);
  assert.equal(normalizeConstructionYear({constructionYear:null,constructionAge:CONSTRUCTION_AGE_OPTIONS[0]}).constructionYear,null,'An explicitly cleared year never revives an old display category');
  for(const [index,age]of [5,20,35,45,60].entries())assert.deepEqual(normalizeConstructionYear({constructionAge:CONSTRUCTION_AGE_OPTIONS[index]},{year:2026}),{constructionYear:Math.max(1950,2026-age),constructionYearExact:false});
});

test('year-based age buckets roll over at UTC year boundaries and keep exact/approximate matching equal',()=>{
  for(const [age,index]of [[0,0],[9,0],[10,1],[30,1],[31,2],[40,2],[41,3],[50,3],[51,4]]){
    const value={constructionYear:2026-age,constructionYearExact:true,constructionAge:'stale display text'};
    assert.equal(constructionAgeForProperty(value,2026),CONSTRUCTION_AGE_OPTIONS[index]);
    assert.equal(constructionAgeForProperty({...value,constructionYearExact:false},2026),CONSTRUCTION_AGE_OPTIONS[index]);
  }
  assert.equal(constructionAgeForProperty({constructionYear:1950},2026),CONSTRUCTION_AGE_OPTIONS[4]);
  assert.equal(constructionAgeForProperty({constructionYear:null,constructionAge:CONSTRUCTION_AGE_OPTIONS[0]},2026),'');
  assert.equal(constructionAgeForProperty({constructionYear:2017},2026),CONSTRUCTION_AGE_OPTIONS[0]);
  assert.equal(constructionAgeForProperty({constructionYear:2017},2027),CONSTRUCTION_AGE_OPTIONS[1]);
});

test('higher floors with a lift extend only selected numeric floors and preserve every exclusion',()=>{
  const wanted={type:'Lakás',floors:[1,3],higherFloorWithElevator:true};
  assert.equal(attributesCompatible({type:'Lakás',floor:5,elevator:true},wanted),true);
  assert.equal(attributesCompatible({type:'Lakás',floor:5,elevator:false},wanted),false);
  assert.equal(attributesCompatible({type:'Lakás',floor:2,elevator:true},wanted),false,'The extension does not fill unselected lower gaps');
  assert.equal(attributesCompatible({type:'Lakás',floor:3,elevator:false},wanted),true);
  assert.equal(attributesCompatible({type:'Lakás',floor:null,elevator:true},wanted),false);
  assert.equal(attributesCompatible({type:'Lakás',floor:5,buildingFloors:5,elevator:true},{...wanted,excludeTopFloor:true}),false);
  assert.equal(attributesCompatible({type:'Lakás',floor:5,isAttic:true,elevator:true},{...wanted,atticPreference:'exclude'}),false);
  assert.equal(attributesCompatible({type:'Lakás',floor:null,elevator:false},{higherFloorWithElevator:true}),true,'An unselected floor range stays unrestricted');
  assert.equal(normalizeSearchAttributes({type:'Ház',floors:[1],higherFloorWithElevator:true},{strict:true}).higherFloorWithElevator,false);
});

test('land writes carry canonical optional facts and clear every residential attribute before validation',()=>{
 const p=normalizePropertyAttributes({type:'Telek',landType:'Lakóövezeti telek',landPosition:'Belterület',landZone:'Lke',maxBuildability:'0',maxBuildingHeight:'7.5',landElectricity:'plot',landWater:'street',landGas:'none',rooms:-3,wholeRooms:5,halfRooms:2,condition:'invalid',floor:'invalid',buildingFloors:-4,constructionYear:1500,heatingType:'invalid',parkingTypes:['invalid'],elevator:true,balcony:true,lotArea:900},{strict:true});
 assert.deepEqual([p.rooms,p.wholeRooms,p.halfRooms,p.lotArea,p.condition,p.floor,p.buildingFloors,p.heatingType,p.elevator],[0,null,null,null,'',null,null,'',false]);
 assert.deepEqual([p.maxBuildability,p.maxBuildingHeight,p.landElectricity],[0,7.5,'plot']);
 assert.equal(LAND_TYPE_OPTIONS.length,7);assert.equal(LAND_POSITION_OPTIONS.length,3);assert.equal(LAND_ZONE_OPTIONS.length,11);
 assert.deepEqual(LAND_UTILITY_OPTIONS.map(option=>option.value),['','plot','street','none']);
 for(const field of ['maxBuildability','maxBuildingHeight'])for(const invalid of [-1,true,'bad',Infinity,0.001])assert.throws(()=>normalizePropertyAttributes({type:'Telek',[field]:invalid},{strict:true}));
 assert.throws(()=>normalizePropertyAttributes({type:'Telek',maxBuildability:101},{strict:true}));
 assert.equal(normalizePropertyAttributes({type:'Telek',maxBuildingHeight:9999.99},{strict:true}).maxBuildingHeight,9999.99);assert.throws(()=>normalizePropertyAttributes({type:'Telek',maxBuildingHeight:10000},{strict:true}));assert.equal(normalizePropertyAttributes({type:'Telek',maxBuildability:30.01},{strict:true}).maxBuildability,30.01);
 for(const field of ['minBuildability','minBuildingHeight'])assert.throws(()=>normalizeSearchAttributes({type:'Telek',[field]:0.001},{strict:true}));assert.equal(normalizeSearchAttributes({type:'Telek',minBuildingHeight:9999.99},{strict:true}).minBuildingHeight,9999.99);assert.throws(()=>normalizeSearchAttributes({type:'Telek',minBuildingHeight:10000},{strict:true}));
 assert.throws(()=>normalizePropertyAttributes({type:'Telek',landElectricity:'available'},{strict:true}));
 for(const changes of [{landType:'unknown'},{landZone:'lke'},{landPosition:'unknown'},{landWater:'unknown'}])assert.throws(()=>normalizePropertyAttributes({type:'Telek',...changes},{strict:true}));
 const home=normalizePropertyAttributes(completeProperty({landType:'Lakóövezeti telek',maxBuildability:35,landWater:'plot'}),{strict:true});assert.deepEqual([home.landType,home.maxBuildability,home.landWater],['',null,'']);
 assert.ok(landDetailEntries(p).some(([label,value])=>label==='Maximális beépíthetőség'&&value==='0%'));
 assert.ok(landDetailEntries(p).some(([label,value])=>label==='Építési övezet'&&value==='Kertvárosias lakóterület (Lke)'));
});
test('land searches use independent OR categories, numeric minimums and explicit known utility facts',()=>{
 const p={type:'Telek',landType:'Lakóövezeti telek',landPosition:'Belterület',landZone:'Lke',maxBuildability:30,maxBuildingHeight:7.5,landElectricity:'plot',landWater:'street',landGas:'none'};
 const s=normalizeSearchAttributes({type:'Telek',landTypes:['Lakóövezeti telek','Egyéb telek'],landPositions:['Belterület'],landZones:['Lke'],minBuildability:30,minBuildingHeight:7.5,landElectricityOptions:['plot','street'],landWaterOptions:['street'],landGasOptions:['none'],minRooms:-3,conditions:['invalid'],floors:['invalid'],airConditioning:true},{strict:true});
 assert.deepEqual([s.minRooms,s.conditions,s.floors,s.airConditioning],[null,[],[],false]);assert.equal(attributesCompatible(p,s),true);
 for(const [field,value] of [['landPosition','Külterület'],['landZone','Gip'],['maxBuildability',29.9],['maxBuildingHeight',7.4],['landElectricity',''],['landGas','plot']])assert.equal(attributesCompatible({...p,[field]:value},s),false,field);
 assert.equal(attributesCompatible({...p,maxBuildability:null},{type:'Telek',minBuildability:0}),false);
 assert.equal(attributesCompatible({...p,maxBuildability:0},{type:'Telek',minBuildability:0}),true);
 assert.throws(()=>normalizeSearchAttributes({type:'Telek',landTypes:'Lakóövezeti telek'},{strict:true}),/listaként/);
 assert.throws(()=>normalizeSearchAttributes({type:'Telek',landWaterOptions:['available']},{strict:true}));
 const home=normalizeSearchAttributes({type:'Lakás',landTypes:['Egyéb telek'],minBuildability:30});assert.deepEqual([home.landTypes,home.minBuildability],[[],null]);
});


test('each utility has distinct fixed illustrations for unknown, plot, street and absent states',()=>{
 const all=[];
 for(const kind of ['landElectricity','landWater','landGas','landSewer']){
  const illustrations=LAND_UTILITY_OPTIONS.map(({value})=>attributeCardIllustration(kind,value));
  assert.equal(new Set(illustrations).size,4,'The current availability must visibly change the illustration');
  for(const image of illustrations){
   assert.match(image,/<svg[^>]*viewBox="0 0 160 104"[^>]*aria-hidden="true"/);
   assert.doesNotMatch(image,/undefined|NaN|<script|<foreignObject|(?:href|src)="https?:/);
   assert.equal((image.match(/data-utility-device=/g)||[]).length,1,'A utility state contains one solid device, never ghost copies');
   assert.doesNotMatch(image,/\bopacity=|filter:/,'Unavailable and unknown states use clear symbols rather than transparent overlapping artwork');
  }
  const arbitrary=attributeCardIllustration(kind,'<script>alert(1)</script>');
  assert.doesNotMatch(arbitrary,/<script/);
  all.push(...illustrations);
 }
 assert.equal(new Set(all).size,16,'Utility identities remain distinct in every state');
});

test('commercial subtypes remain optional, OR-searchable and independent of rooms and optional floor metadata',()=>{
 for(const commercialType of ['',...COMMERCIAL_TYPE_OPTIONS]){
  const value=normalizePropertyAttributes({type:'Üzlethelyiség',condition:'Jó',commercialType,rooms:'invalid',wholeRooms:999,halfRooms:-3},{strict:true});
  assert.equal(value.commercialType,commercialType);assert.deepEqual([value.rooms,value.wholeRooms,value.halfRooms,value.floor,value.buildingFloors],[0,null,null,null,null]);assert.equal(hasRoomParameters(value),false);assert.equal(roomLabel(value),'');
  assert.equal(commercialDetailEntries(value).length,commercialType?1:0);
 }
 assert.throws(()=>normalizePropertyAttributes({type:'Üzlethelyiség'},{strict:true}),/állapot/);
 assert.throws(()=>normalizePropertyAttributes({type:'Üzlethelyiség',condition:'Jó',commercialType:'Nem létező'},{strict:true}),/üzlethelyiségtípust/);
 assert.throws(()=>normalizePropertyAttributes({type:'Üzlethelyiség',condition:'Jó',floor:3,buildingFloors:2},{strict:true}),/emelet/);
 const query=normalizeSearchAttributes({type:'Üzlethelyiség',commercialTypes:['Utcai bejáratos','Egyéb','Utcai bejáratos'],minRooms:'invalid',maxRooms:-1},{strict:true});
 assert.deepEqual(query.commercialTypes,['Utcai bejáratos','Egyéb']);assert.equal(query.minRooms,null);assert.equal(query.maxRooms,null);
 assert.equal(attributesCompatible({type:'Üzlethelyiség',commercialType:'Egyéb'},query),true);assert.equal(attributesCompatible({type:'Üzlethelyiség',commercialType:'Üzletházon belüli'},query),false);assert.equal(attributesCompatible({type:'Üzlethelyiség'},query),false);
 assert.throws(()=>normalizeSearchAttributes({type:'Üzlethelyiség',commercialTypes:['invalid']},{strict:true}),/üzlethelyiség/);
 assert.equal(normalizePropertyAttributes({type:'Lakás',commercialType:'invalid'}).commercialType,'');assert.deepEqual(normalizeSearchAttributes({type:'Ház',commercialTypes:['invalid']},{strict:true}).commercialTypes,[]);
});

// Budget-help tests use the actual small markup/binder region without mounting the full application.
{
 const source=await fs.readFile(new URL('../dist/app.js',import.meta.url),'utf8'),styles=await fs.readFile(new URL('../dist/style.css',import.meta.url),'utf8');
 const start=source.indexOf('function searchBudgetFields('),end=source.indexOf('function numberedBuildingChoice(',start);
 assert.ok(start>=0&&end>start,'Budget controls and their binder have a bounded source region');
 const definitions=['const esc=','const hasAttribute=','const cleanFieldLabel=','const requiredMarker=','function field('].map(prefix=>{
  const line=source.split('\n').find(line=>line.startsWith(prefix));assert.ok(line,'Missing shared markup helper: '+prefix);return line;
 }).join('\n');
 const introduction='Nyugodtan add meg, hogy pontosan mit keresel. Nem zárunk ki találatokat csak azért, mert nem egyeznek pontosan az elképzeléseiddel.';
 const hiddenCopy='Az elrejtést bepipálva mások nem láthatják a maximum áradat, csak te.';
 function harness({native=true}={}){
  const ctx=vm.createContext({icon:name=>`<svg data-icon="${name}" aria-hidden="true"></svg>`});
  vm.runInContext(definitions+'\n'+source.slice(start,end)+';globalThis.budget={render:searchBudgetFields,bind:bindSearchBudgetHelp};',ctx);
  const markup=ctx.budget.render({maxPrice:80,publicMaxPrice:70,hideMaxPrice:false}),nodes=new Map();let focused=null;
  for(const match of markup.matchAll(/<([a-z][\w-]*)\b[^>]*\sid="([^"]+)"[^>]*>/gi)){
   const attributes=Object.fromEntries([...match[0].matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([,name,value])=>[name,value??''])),listeners=new Map();
   const node={id:match[2],tagName:match[1].toUpperCase(),attributes,value:attributes.value??'',checked:Object.hasOwn(attributes,'checked'),disabled:Object.hasOwn(attributes,'disabled'),
    getAttribute:name=>attributes[name]??null,setAttribute:(name,value)=>{attributes[name]=String(value);},removeAttribute:name=>{delete attributes[name];},
    addEventListener:(name,handler)=>{const list=listeners.get(name)||[];list.push(handler);listeners.set(name,list);},focus:()=>{focused=node.id;},getBoundingClientRect:()=>({left:20,top:20,right:220,bottom:120}),
    emit(type,properties={}){const event={type,target:node,defaultPrevented:false,stopped:false,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},...properties};for(const handler of listeners.get(type)||[])handler(event);return event;}
   };
   if(native&&node.tagName==='DIALOG'){node.showModal=()=>node.setAttribute('open','');node.close=()=>{node.removeAttribute('open');node.emit('close');};}
   nodes.set(node.id,node);
  }
  const get=id=>{assert.ok(nodes.has(id),'Missing budget control '+id);return nodes.get(id);};
  ctx.budget.bind({querySelector:selector=>get(selector.slice(1))});
  const values=()=>JSON.stringify(['f-maxPrice','f-publicMaxPrice','f-hideMaxPrice'].map(id=>{const node=get(id);return [node.value,node.checked,node.disabled];}));
  return {markup,get,values,get focused(){return focused;}};
 }
 test('buyer introduction stays red and explains that imperfect matches are retained',()=>{
  assert.equal(source.match(/<p class="modal-description editor-match-note">([^<]*)<\/p>/)?.[1],introduction);
  assert.match(styles,/\.entity-wizard \.editor-match-note\{color:#ac352e\}/);
 });
 test('the hiding question mark is outside its checkbox label and uses the existing budget dialog style',()=>{
  const h=harness();
  assert.match(h.markup,/<label class="budget-hide-choice"[^>]*>[\s\S]*?>Elrejtés<\/label><button id="max-price-hide-info"[^>]*class="budget-info-button"/);
  assert.equal(h.get('max-price-hide-info').getAttribute('type'),'button');assert.equal(h.get('max-price-hide-info').getAttribute('aria-controls'),'hidden-budget-help');assert.equal(h.get('max-price-hide-info').getAttribute('aria-haspopup'),'dialog');
  assert.equal(h.get('hidden-budget-help').getAttribute('class'),'budget-help-dialog');assert.ok(h.markup.includes('<p id="hidden-budget-help-copy" class="detail-copy">'+hiddenCopy+'</p>'));
  assert.match(h.markup,/Mire jó a megjelenített maximum ár\?/);assert.match(h.markup,/Így meg tudod őrizni az alkupozíciódat/,'The original displayed-maximum explanation remains available');
 });
 for(const native of [true,false])test((native?'native':'fallback')+' budget dialogs open and close independently without changing the amount or privacy choice',()=>{
  const h=harness({native}),initial=h.values();
  for(const [infoId,dialogId] of [['max-price-hide-info','hidden-budget-help'],['public-max-price-info','public-budget-help']]){
   const info=h.get(infoId),dialog=h.get(dialogId),other=h.get(dialogId==='hidden-budget-help'?'public-budget-help':'hidden-budget-help');
   const click=info.emit('click');assert.equal(click.defaultPrevented,true);assert.equal(dialog.getAttribute('open'),'');assert.equal(info.getAttribute('aria-expanded'),'true');assert.equal(other.getAttribute('open'),null);assert.equal(h.values(),initial);
   h.get(dialogId+'-understood').emit('click');assert.equal(dialog.getAttribute('open'),null);assert.equal(info.getAttribute('aria-expanded'),'false');assert.equal(h.focused,infoId);
   info.emit('click');const escape=dialog.emit('keydown',{key:'Escape'});assert.equal(escape.defaultPrevented,true);assert.equal(escape.stopped,true);assert.equal(dialog.getAttribute('open'),null);assert.equal(h.focused,infoId);
   info.emit('click');dialog.emit('click',{clientX:50,clientY:50});assert.equal(dialog.getAttribute('open'),'','An ordinary dialog-content click cannot close it');dialog.emit('click',{clientX:0,clientY:0});assert.equal(dialog.getAttribute('open'),null);assert.equal(h.focused,infoId);
   info.emit('click');h.get(dialogId+'-close').emit('click');assert.equal(dialog.getAttribute('open'),null);assert.equal(h.values(),initial);
  }
 });
}
