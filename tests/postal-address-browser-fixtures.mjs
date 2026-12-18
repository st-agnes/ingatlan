import {validateCataloguePropertyAddress} from '../dist/property-address.js';

// Small, pinned real postal records keep HTTP browser fixtures independent of
// live providers. Catalogue coverage and backend validation have their own tests.
const streets=[
 {kind:'street',id:'street:aae22ff8e2d0fa698c0291dc',city:'Debrecen',district:null,name:'Böszörményi',type:'út',streetName:'Böszörményi út',label:'Debrecen, Böszörményi út',postalCodes:['4002','4027','4032'],aliases:[]},
 {kind:'street',id:'street:355740bed13e780fde94a78c',city:'Budapest',district:'V.',name:'Nádor',type:'utca',streetName:'Nádor utca',label:'Budapest V. kerület, Nádor utca',postalCodes:['1051'],aliases:[]}
];

export function propertyAddressResponse(input){
 try{return {body:validateCataloguePropertyAddress(input,streets),status:200};}
 catch(error){return {body:{message:error.message},status:400};}
}
