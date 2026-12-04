import {publicFirstName} from './public-profile.js';

const text=value=>typeof value==='string'?value.trim().replace(/\s+/gu,' '):'';
const owns=(value,key)=>value!=null&&Object.hasOwn(value,key);

/** Canonical personal-name fields. Legacy full names are interpreted only on old reads/writes. */
export function normalizeUserNames(value={}, {strict=false}={}) {
  value=value&&typeof value==='object'?value:{};
  const structured=owns(value,'firstName')||owns(value,'lastName');
  let firstName,lastName;
  if(structured){firstName=text(value.firstName);lastName=text(value.lastName);}
  else{
    const words=text(value.name??value.displayName).split(' ').filter(Boolean);
    firstName=words.pop()||'';lastName=words.join(' ');
  }
  if(strict){
    if(!firstName)throw new Error('A keresztnév megadása kötelező.');
    if(firstName.length>100)throw new Error('A keresztnév legfeljebb 100 karakter lehet.');
    if(lastName.length>100)throw new Error('A vezetéknév legfeljebb 100 karakter lehet.');
    if(structured&&value.lastName!=null&&typeof value.lastName!=='string')throw new Error('Érvényes vezetéknevet adj meg.');
  }
  return {firstName,lastName};
}

export function userDisplayName(value) {
  const {firstName,lastName}=normalizeUserNames(value);
  return [lastName,firstName].filter(Boolean).join(' ');
}

/** Public identity uses the declared given name and never the private family name. */
export function publicUserFirstName(value) {
  if(!value)return '';
  if(!owns(value,'firstName')&&!owns(value,'lastName'))return publicFirstName(value.name??value.displayName);
  const firstName=normalizeUserNames(value).firstName;
  if(!firstName||firstName.length>40)return '';
  return firstName.split(' ').every(word=>publicFirstName(word)===word)?firstName:'';
}
