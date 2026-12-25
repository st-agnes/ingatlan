/** Canonical optional land facts and matching preferences. Land size uses area/minArea/maxArea. */
export const LAND_TYPE_OPTIONS = Object.freeze(['Lakóövezeti telek','Üdülőövezeti telek','Kereskedelmi, szolgáltató telek','Ipari telek','Mezőgazdasági terület','Erdőterület','Egyéb telek']);
export const LAND_POSITION_OPTIONS = Object.freeze(['Külterület','Belterület','Zártkert']);
export const LAND_ZONE_OPTIONS = Object.freeze([
  ['Lke','Kertvárosias lakóterület'],['Lf','Falusias lakóterület'],['Lk','Kisvárosias lakóterület'],['Ln','Nagyvárosias lakóterület'],
  ['Vt','Településközponti vegyes terület'],['Gksz','Kereskedelmi, szolgáltató gazdasági terület'],['Gip','Ipari gazdasági terület'],
  ['Üh','Hétvégi házas üdülőterület'],['Üü','Üdülőházas üdülőterület'],['Má','Általános mezőgazdasági terület'],['Mk','Kertes mezőgazdasági terület']
].map(([value,label])=>Object.freeze({value,label})));
export const LAND_UTILITY_OPTIONS = Object.freeze([
  {value:'',label:'Nincs megadva'},{value:'plot',label:'Telken belül'},{value:'street',label:'Utcában'},{value:'none',label:'Nincs'}
].map(Object.freeze));
export const LAND_MAX_BUILDING_HEIGHT = 9999.99;
export const LAND_PROPERTY_FIELDS = Object.freeze(['landType','landPosition','landZone','maxBuildability','maxBuildingHeight','landElectricity','landWater','landGas','landSewer']);
export const LAND_SEARCH_FIELDS = Object.freeze(['landTypes','landPositions','landZones','minBuildability','minBuildingHeight','landElectricityOptions','landWaterOptions','landGasOptions','landSewerOptions']);
export const isLandProperty = value => String(typeof value==='string'?value:value?.type??'').trim().toLocaleLowerCase('hu')==='telek';
export const landUtilityLabel = value => LAND_UTILITY_OPTIONS.find(option=>option.value===value)?.label||LAND_UTILITY_OPTIONS[0].label;
const pick=(value,options,strict)=>{
  if(value==null||value==='')return '';
  if(typeof value==='string'&&options.includes(value.trim()))return value.trim();
  if(strict)throw new Error('Érvénytelen telekadat-választás.');
  return '';
};
const nullableNumber=(value,max,label,strict)=>{
  if(value==null||typeof value==='string'&&!value.trim())return null;
  const number=typeof value==='boolean'?NaN:Number(value);
  if(Number.isFinite(number)&&number>=0&&number<=max&&Math.round(number*100)/100===number)return number;
  if(strict)throw new Error(`${label}: 0 és ${max.toLocaleString('hu-HU')} közötti számot adj meg, legfeljebb két tizedesjeggyel.`);
  return null;
};
const selections=(value,options,strict)=>{
  if(value==null||value==='')return [];
  if(!Array.isArray(value)){if(strict)throw new Error('A telek keresési feltételeit listaként add meg.');return [];}
  if(strict&&value.length>50)throw new Error('Legfeljebb 50 telekfeltétel adható meg.');
  return [...new Set(value.slice(0,50).map(item=>pick(item,options,strict)).filter(Boolean))];
};
const zoneValues=LAND_ZONE_OPTIONS.map(option=>option.value),utilityValues=LAND_UTILITY_OPTIONS.map(option=>option.value).filter(Boolean);
const residentialProperty={rooms:0,wholeRooms:null,halfRooms:null,lotArea:null,condition:'',building:'',constructionYear:null,constructionYearExact:false,constructionAge:'',view:'',ceilingHeight:'',floor:null,buildingFloors:null,floorIsUpperRange:false,isAttic:null,balcony:null,balconyArea:null,elevator:false,privateGarden:null,heatingType:'',energyRating:'',energyRatingScheme:'',parkingType:'',parkingTypes:[],insulated:null,airConditioning:null,solarPanels:null};
const residentialSearch={minRooms:null,maxRooms:null,conditions:[],buildings:[],constructionAges:[],views:[],ceilingHeight:'',floors:[],heatingTypes:[],atticPreference:'',minEnergyRating:'',excludeTopFloor:false,higherFloorWithElevator:false,excludeGroundFloorAndBelow:false,airConditioning:false,privateGarden:false,balcony:false,elevator:false,moveIn:''};
export function normalizePropertyLand(value={}, {strict=false}={}) {
  const land=isLandProperty(value),result={...value};
  if(land){Object.assign(result,Object.fromEntries(Object.entries(residentialProperty).map(([field,item])=>[field,Array.isArray(item)?[]:item])));delete result.secondaryHeatingType;delete result.sharedGarden;}
  for(const [field,options] of [['landType',LAND_TYPE_OPTIONS],['landPosition',LAND_POSITION_OPTIONS],['landZone',zoneValues],...['landElectricity','landWater','landGas','landSewer'].map(field=>[field,utilityValues])])result[field]=land?pick(value[field],options,strict):'';
  result.maxBuildability=land?nullableNumber(value.maxBuildability,100,'A beépíthetőség',strict):null;
  result.maxBuildingHeight=land?nullableNumber(value.maxBuildingHeight,LAND_MAX_BUILDING_HEIGHT,'Az építménymagasság',strict):null;
  return result;
}
export function normalizeSearchLand(value={}, {strict=false}={}) {
  const land=isLandProperty(value),result={...value};
  if(land){Object.assign(result,Object.fromEntries(Object.entries(residentialSearch).map(([field,item])=>[field,Array.isArray(item)?[]:item])));delete result.secondaryHeatingType;delete result.sharedGarden;}
  for(const [field,options] of [['landTypes',LAND_TYPE_OPTIONS],['landPositions',LAND_POSITION_OPTIONS],['landZones',zoneValues],...['landElectricityOptions','landWaterOptions','landGasOptions','landSewerOptions'].map(field=>[field,utilityValues])])result[field]=land?selections(value[field],options,strict):[];
  result.minBuildability=land?nullableNumber(value.minBuildability,100,'A minimum beépíthetőség',strict):null;
  result.minBuildingHeight=land?nullableNumber(value.minBuildingHeight,LAND_MAX_BUILDING_HEIGHT,'A minimum építménymagasság',strict):null;
  return result;
}
/** OR within one selected list, AND across facts; unknown facts cannot satisfy a selected condition. */
export function landAttributesCompatible(property,search){
  const p=normalizePropertyLand(property),s=normalizeSearchLand(search);
  if(!isLandProperty(s))return true;
  for(const [field,plural] of [['landType','landTypes'],['landPosition','landPositions'],['landZone','landZones'],['landElectricity','landElectricityOptions'],['landWater','landWaterOptions'],['landGas','landGasOptions'],['landSewer','landSewerOptions']])if(s[plural].length&&!s[plural].includes(p[field]))return false;
  for(const [field,min] of [['maxBuildability','minBuildability'],['maxBuildingHeight','minBuildingHeight']])if(s[min]!=null&&(p[field]==null||p[field]<s[min]))return false;
  return true;
}

/** Publicly safe, optional detail rows shared by cards, listings and profile dialogs. */
export function landDetailEntries(value={}, {search=false}={}) {
  const data=search?normalizeSearchLand(value):normalizePropertyLand(value);
  if(!isLandProperty(data))return [];
  const result=[],zone=value=>{const option=LAND_ZONE_OPTIONS.find(item=>item.value===value);return option?`${option.label} (${option.value})`:'';};
  const add=(label,value)=>{if(value!=null&&value!=='')result.push([label,value]);};
  for(const [field,plural,label,format] of [['landType','landTypes','Telek típusa',value=>value],['landPosition','landPositions','Telek fekvése',value=>value],['landZone','landZones','Építési övezet',zone]])add(label,search?data[plural].map(format).join(' vagy '):data[field]?format(data[field]):'');
  const number=value=>Number(value).toLocaleString('hu-HU',{maximumFractionDigits:2});
  for(const [field,label,unit] of search?[['minBuildability','Minimum beépíthetőség','%'],['minBuildingHeight','Minimum épületmagasság',' m']]:[['maxBuildability','Maximális beépíthetőség','%'],['maxBuildingHeight','Maximális épületmagasság',' m']])if(data[field]!=null)add(label,number(data[field])+unit);
  for(const [suffix,label] of [['Electricity','Villany'],['Water','Víz'],['Gas','Gáz'],['Sewer','Csatorna']])add(label,search?data['land'+suffix+'Options'].map(landUtilityLabel).join(' vagy '):data['land'+suffix]?landUtilityLabel(data['land'+suffix]):'');
  return result;
}
