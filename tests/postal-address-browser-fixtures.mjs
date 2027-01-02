import {validateCataloguePropertyAddress} from '../dist/property-address.js';

// Small, pinned real postal records keep HTTP browser fixtures independent of
// live providers. Catalogue coverage and backend validation have their own tests.
const streets=[
 {kind:'street',id:'street:aae22ff8e2d0fa698c0291dc',city:'Debrecen',district:null,name:'Böszörményi',type:'út',streetName:'Böszörményi út',label:'Debrecen, Böszörményi út',postalCodes:['4002','4027','4032'],aliases:[]},
 {kind:'street',id:'street:355740bed13e780fde94a78c',city:'Budapest',district:'V.',name:'Nádor',type:'utca',streetName:'Nádor utca',label:'Budapest V. kerület, Nádor utca',postalCodes:['1051'],aliases:[]},
 {kind:'street',id:'street:81c63ddaf2db3c408e56ca39',city:'Budapest',district:'XIII.',name:'Pozsonyi',type:'út',streetName:'Pozsonyi út',label:'Budapest XIII. kerület, Pozsonyi út',postalCodes:['1133','1137'],aliases:[]}
];

export function propertyAddressResponse(input,catalogue=streets){
 try{return {body:{...validateCataloguePropertyAddress(input,catalogue),addressValidation:'fixture-address-verification',addressValidationExpiresAt:'2099-01-01T00:00:00.000Z'},status:200};}
 catch(error){return {body:{message:error.message},status:400};}
}
