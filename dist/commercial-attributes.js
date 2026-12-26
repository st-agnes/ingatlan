import {isLandProperty} from './land-attributes.js';

/** Optional commercial subtypes share one canonical value across forms, ranking and API payloads. */
export const COMMERCIAL_TYPE_OPTIONS=Object.freeze(['Utcai bejáratos','Üzletházon belüli','Udvarban található','Egyéb']);
export const COMMERCIAL_PROPERTY_FIELDS=Object.freeze(['commercialType']);
export const COMMERCIAL_SEARCH_FIELDS=Object.freeze(['commercialTypes']);
export const isCommercialProperty=value=>String(typeof value==='string'?value:value?.type??'').trim().toLocaleLowerCase('hu')==='üzlethelyiség';
export const hasRoomParameters=value=>!isLandProperty(value)&&!isCommercialProperty(value);
const choice=(value,strict)=>{
 if(value==null||value==='')return '';
 if(typeof value==='string'&&COMMERCIAL_TYPE_OPTIONS.includes(value.trim()))return value.trim();
 if(strict)throw new Error('Válassz érvényes üzlethelyiségtípust.');
 return '';
};
export function normalizePropertyCommercial(value={}, {strict=false}={}){
 const commercial=isCommercialProperty(value);
 return {...value,commercialType:commercial?choice(value.commercialType,strict):'',...(commercial?{rooms:0,wholeRooms:null,halfRooms:null}:{})};
}
export function normalizeSearchCommercial(value={}, {strict=false}={}){
 const commercial=isCommercialProperty(value),raw=commercial?value.commercialTypes:null;
 if(strict&&raw!=null&&raw!==''&&!Array.isArray(raw))throw new Error('Az üzlethelyiség keresett típusait listaként add meg.');
 if(strict&&Array.isArray(raw)&&raw.length>50)throw new Error('Legfeljebb 50 üzlethelyiségtípus adható meg.');
 const commercialTypes=Array.isArray(raw)?[...new Set(raw.slice(0,50).map(item=>choice(item,strict)).filter(Boolean))]:[];
 return {...value,commercialTypes,...(commercial?{minRooms:null,maxRooms:null}:{})};
}
export function commercialAttributesCompatible(property,search){
 const selected=normalizeSearchCommercial(search).commercialTypes;
 return !isCommercialProperty(search)||!selected.length||selected.includes(normalizePropertyCommercial(property).commercialType);
}
export function commercialDetailEntries(value={}, {search=false}={}){
 if(!isCommercialProperty(value))return [];
 const type=search?normalizeSearchCommercial(value).commercialTypes.join(' vagy '):normalizePropertyCommercial(value).commercialType;
 return type?[['Üzlethelyiség típusa',type]]:[];
}
