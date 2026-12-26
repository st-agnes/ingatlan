import {getLocation,isPropertyLocation,resolveStreetLocation,streetBelongsToLocation} from './locations.js';

const invalidHouse=()=>new Error('Ellenőrizd a házszámot. Például: 12 vagy 12/A.');

/** Use one Google-friendly spelling without collapsing distinct numeric ranges and suffixes. */
export function normalizeHouseNumber(value) {
  if(typeof value!=='string'||value.length>32||/[\p{Cc}]/u.test(value.replace(/\p{White_Space}/gu,'')))throw invalidHouse();
  const text=value.normalize('NFKC').replace(/\p{White_Space}/gu,'').replace(/[⁄∕]/gu,'/').replace(/\p{Pd}/gu,'-').toUpperCase();
  const plain=text.match(/^([0-9]{1,5})\.?$/u);
  if(plain)return plain[1];
  const letter=text.match(/^([0-9]{1,5})[./\\_:,\-]*([\p{L}]{1,6})\.?$/u);
  if(letter)return letter[1]+'/'+letter[2];
  const numeric=text.match(/^([0-9]{1,5})([/\-])([0-9]{1,6})\.?$/u);
  if(numeric)return numeric[1]+numeric[2]+numeric[3];
  throw invalidHouse();
}

/** Demo counterpart to the backend catalogue check; this never invents a geocoded position. */
export function validateCataloguePropertyAddress(input,streets) {
  const location=getLocation(input?.locationId);
  if(!isPropertyLocation(location))throw new Error('Válassz érvényes települést vagy budapesti kerületet.');
  const candidates=input.streetId?streets.filter(street=>street.id===input.streetId):streets;
  const street=resolveStreetLocation(input.street,location,input.postalCode,candidates);
  if(!street||input.streetId&&input.streetId!==street.id||!streetBelongsToLocation(street,location))
    throw new Error('Az utca nem található a kiválasztott település közterület-katalógusában. Válassz a felajánlott utcák közül.');
  const resolved=location.id==='city:Budapest'&&street.district
    ?Array.from({length:23},(_value,index)=>getLocation(`district:Budapest:${index+1}`)).find(item=>item?.district===street.district)||location:location;
  return {locationId:resolved.id,city:resolved.city,district:resolved.district||'',street:street.streetName,streetId:street.id,
    houseNumber:normalizeHouseNumber(input.houseNumber),postalCode:String(input.postalCode||'').trim()};
}


/** A user-selected point is allowed only for a land property without a postal address. */
export const hasNoPostalAddress = input => input?.noPostalAddress===true || input?.noPostalAddress==='true' || input?.noPostalAddress==null&&input?.addressDetails?.noPostalAddress===true;
export function validateMapPropertyAddress(input) {
  const location=getLocation(input?.locationId);
  if(!isPropertyLocation(location))throw new Error('Add meg, melyik településen található az ingatlan.');
  if(String(input?.type??'').trim().toLocaleLowerCase('hu')!=='telek'||!hasNoPostalAddress(input))throw new Error('Postai cím nélküli térképes helyszínt csak telekhez adhatsz meg.');
  const read=(field,coordinate)=>{const value=Object.hasOwn(input,field)?input[field]:input.addressDetails?.[coordinate];return typeof value!=='number'&&typeof value!=='string'||typeof value==='string'&&!value.trim()?NaN:Number(value);};
  const mapLatitude=read('mapLatitude','latitude'),mapLongitude=read('mapLongitude','longitude');
  if(!Number.isFinite(mapLatitude)||!Number.isFinite(mapLongitude)||mapLatitude<45.7||mapLatitude>48.65||mapLongitude<16||mapLongitude>23)throw new Error('Jelöld meg a telek helyét a magyarországi térképen.');
  return {locationId:location.id,city:location.city,district:location.district||'',noPostalAddress:true,street:'',streetId:null,houseNumber:'',postalCode:'',mapLatitude,mapLongitude};
}
