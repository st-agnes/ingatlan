/** Public, fictional fixtures for the explicitly identified Google Cloud test site. */
import {normalizePropertyLand,normalizeSearchLand,LAND_TYPE_OPTIONS,LAND_POSITION_OPTIONS,LAND_ZONE_OPTIONS} from '../../dist/land-attributes.js';
import {normalizeCondition,normalizePropertyAttributes,normalizeSearchAttributes} from '../../dist/attributes.js';
import {COMMERCIAL_TYPE_OPTIONS} from '../../dist/commercial-attributes.js';
import {readFileSync} from 'node:fs';

// Publicly mapped addresses supply real text and independently mapped source
// points. The listings remain explicitly fictional, not homes offered for sale.
export const DEMO_PUBLIC_ADDRESSES=Object.freeze(JSON.parse(readFileSync(new URL('../../backend/Otthonra.Api/Data/test-property-addresses.json',import.meta.url),'utf8')).addresses);
const fixtureAddress=(input,scenario,index=0)=>{
 const candidates=DEMO_PUBLIC_ADDRESSES.filter(address=>address.locationId===input.locationId&&(scenario?address.scenario===scenario:!address.scenario));
 const preferred=candidates.filter(address=>address.neighborhoodNames?.includes(input.neighborhood));
 const choices=preferred.length?preferred:candidates;
 const address=choices[index%choices.length];
 if(!address)throw new Error(`Missing public fixture address for ${input.locationId}.`);
 return {street:address.street,streetId:address.streetId,houseNumber:address.houseNumber,postalCode:address.postalCode};
};
export const DEMO_PASSWORD = 'OtthonraDemo2026!';
// The packaged fictional year sample is reproducible; live age matching uses the current UTC year.
export const DEMO_CONSTRUCTION_REFERENCE_YEAR = 2026;

const LEGACY_USERS = [
  {key: 'anna', lastName:'Kovács', firstName:'Anna', email: 'anna@otthonra.local', phone: '+36 30 555 0101', active: {kind: 'search', key: 'anna-budapest'}},
  {key: 'peter', lastName:'Nagy', firstName:'Péter', email: 'peter@otthonra.local', phone: '+36 30 555 0102', active: {kind: 'property', key: 'peter-pozsonyi'}},
  {key: 'eszter', lastName:'Szabó', firstName:'Eszter', email: 'eszter@otthonra.local', phone: '+36 30 555 0103', active: {kind: 'search', key: 'eszter-buda'}}
];

const photos = [
  'https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1400&q=85',
  'https://images.unsplash.com/photo-1600607687920-4e2a09cf159d?auto=format&fit=crop&w=1400&q=85'
];
const fictional = 'Kitalált tesztadat, nem valódi ingatlanhirdetés. ';
export const DEMO_NEIGHBORHOOD_SCENARIO = Object.freeze({
  venkertId: 'neighborhood:e8c749e1fc0a306c717ad312',
  sestakertId: 'neighborhood:f22df415c7b5ea79925e8886',
  venkertProperty: 'reka-debrecen-1', sestakertProperty: 'bence-debrecen-1',
  quarterSearch: 'julia-debrecen-search-1', mixedSearch: 'marton-debrecen-search-1'
});
export const DEMO_STREET_SCENARIO = Object.freeze({
  firstId:'street:aae22ff8e2d0fa698c0291dc', secondId:'street:6cd1dbc01d7aec3be234b7ba',
  firstName:'Böszörményi út', secondName:'Egyetem sugárút',
  firstProperty:'reka-debrecen-1', secondProperty:'bence-debrecen-1',
  streetSearch:'julia-debrecen-search-2', mixedSearch:'marton-debrecen-search-2'
});
export const DEMO_PUBLIC_BUDGET_SCENARIO = Object.freeze({
  property:'regional-hu321-lakas-4-property', search:'regional-hu321-lakas-4-search',
  privateMaximum:80_000_000, publicMaximum:70_000_000, propertyPrice:75_000_000
});
const propertyDefaults = {
  neighborhood: '', address: '', description: fictional, type: 'Lakás', floor: 1,
  condition: 'Jó', building: 'Tégla', balcony: false, elevator: false,
  images: photos, archived: false, lotArea: null, hideStreet:true, hideHouseNumber:true,
  constructionYear:null, constructionYearExact:false
};
const searchDefaults = {
  districts: [], description: fictional, type: 'Lakás', minPrice: null, maxPrice: null,
  minArea: null, maxArea: null, minRooms: null, maxRooms: null, balcony: false,
  elevator: false, moveIn: '3 hónapon belül', financing: 'Önerő', archived: false
};

const LEGACY_FIXTURES = [
  {
    key: 'peter-pozsonyi', owner: 'peter', kind: 'property', input: {
      ...propertyDefaults,
      title: 'Teszt · Napfényes otthon a Pozsonyi útnál', city: 'Budapest', district: 'XIII.',
      locationId: 'district:Budapest:13', neighborhood: 'Újlipótváros',
      price: 79_900_000, area: 68, rooms: 3, floor: 3, condition: 'Új/felújított', balcony: true, elevator: true,
      description: fictional + 'Világos, háromszobás, erkélyes lakás egy liftes házban. A példa Anna budapesti keresésének megfelel.'
    }
  },
  {
    key: 'peter-rozsadomb', owner: 'peter', kind: 'property', input: {
      ...propertyDefaults,
      title: 'Teszt · Zöldre néző lakás a Rózsadombon', city: 'Budapest', district: 'II.',
      locationId: 'district:Budapest:2', neighborhood: 'Rózsadomb',
      price: 92_000_000, area: 74, rooms: 3, balcony: true,
      description: fictional + 'Csendes környezetet, tágas nappalit és saját erkélyt bemutató minta. Eszter budai kereséséhez is illeszkedik.'
    }
  },
  {
    key: 'peter-debrecen', owner: 'peter', kind: 'property', input: {
      ...propertyDefaults,
      title: 'Teszt · Háromszobás lakás Debrecenben', city: 'Debrecen', district: '',
      locationId: 'city:Debrecen', neighborhood: 'Nagyerdő',
      price: 64_900_000, area: 62, rooms: 3, floor: 2, balcony: true,
      description: fictional + 'A több településre megadott keresési igény kipróbálására szolgáló lakás, amely Anna debreceni keresésének megfelel.'
    }
  },
  {
    key: 'anna-solymar-house', owner: 'anna', kind: 'property', input: {
      ...propertyDefaults,
      title: 'Teszt · Kertes családi ház Solymáron', city: 'Solymár', district: '',
      locationId: 'city:Solymár', type: 'Ház', floor: null,
      price: 139_900_000, area: 135, rooms: 5, lotArea: 720,
      description: fictional + 'Ötszobás ház kerttel és megadott telekmérettel. Péter agglomerációs keresésével kipróbálható az eladói és keresői szerep váltása.'
    }
  },
  {
    key: 'eszter-pilisvorosvar-house', owner: 'eszter', kind: 'property', input: {
      ...propertyDefaults,
      title: 'Teszt · Családi ház Pilisvörösváron', city: 'Pilisvörösvár', district: '',
      locationId: 'city:Pilisvörösvár', type: 'Ház', floor: null,
      price: 119_900_000, area: 120, rooms: 4, lotArea: 650,
      description: fictional + 'Négyszobás családi ház tágas telekkel. A minta a több települést elfogadó házkereséshez tartozik.'
    }
  },
  {
    key: 'eszter-ujlipotvaros', owner: 'eszter', kind: 'property', input: {
      ...propertyDefaults,
      title: 'Teszt · Kétszobás erkélyes lakás Újlipótvárosban', city: 'Budapest', district: 'XIII.',
      locationId: 'district:Budapest:13', neighborhood: 'Újlipótváros',
      price: 69_900_000, area: 52, rooms: 2, floor: 4, balcony: true, elevator: true,
      description: fictional + 'Kompakt, erkélyes lakás liftes házban. Anna budapesti keresésében újabb választható ajánlatként jelenhet meg.'
    }
  },
  {
    key: 'anna-budapest', owner: 'anna', kind: 'search', input: {
      ...searchDefaults,
      title: 'Teszt · Világos otthont keresek Budapesten', city: 'Budapest', districts: ['XIII.', 'II.'],
      locationIds: ['district:Budapest:13', 'district:Budapest:2'], maxPrice: 100_000_000,
      minArea: 45, maxArea: null, minRooms: 2, maxRooms: null,
      description: fictional + 'Két kerületben keresett lakás. A minimumár, a maximum alapterület és a maximum szobaszám szándékosan nincs korlátozva.'
    }
  },
  {
    key: 'anna-debrecen', owner: 'anna', kind: 'search', input: {
      ...searchDefaults,
      title: 'Teszt · Debrecen és környéke is érdekel', city: 'Debrecen',
      locationIds: ['city:Debrecen', 'city:Hajdúszoboszló', 'city:Hajdúsámson'],
      maxPrice: 80_000_000, minArea: 50, maxArea: 95, minRooms: 2,
      description: fictional + 'Debrecenben, Hajdúszoboszlón vagy Hajdúsámsonban keresett otthon. Bármelyik felsorolt település megfelelő.'
    }
  },
  {
    key: 'peter-house', owner: 'peter', kind: 'search', input: {
      ...searchDefaults,
      title: 'Teszt · Kertes házat keresek az agglomerációban', city: 'Solymár', type: 'Ház',
      locationIds: ['city:Solymár', 'city:Pilisvörösvár'],
      maxPrice: 150_000_000, minArea: 105, minRooms: 4,
      description: fictional + 'Családi ház keresése Solymáron vagy Pilisvörösváron. A megadott települések bármelyike megfelel, a felső méret- és szobakorlát nyitott.'
    }
  },
  {
    key: 'eszter-buda', owner: 'eszter', kind: 'search', input: {
      ...searchDefaults,
      title: 'Teszt · Erkélyes lakást keresek Budán', city: 'Budapest', districts: ['II.'],
      locationIds: ['district:Budapest:2'], maxPrice: 110_000_000,
      minArea: 60, maxArea: 100, minRooms: 2, maxRooms: 4, balcony: true,
      description: fictional + 'Erkélyes, legalább két szobás lakás a második kerületben. A rózsadombi tesztlakással összepárosítható.'
    }
  }
];


/** Stable batches add new counterparties without resetting any existing decision. */
export const DEFAULT_BATCH = 'alap';
const extraUsers = [
  {key:'daniel-kozvetito', lastName:'Varga', firstName:'Dániel', email:'daniel.kozvetito', accountType:'agent'},
  {key:'kata-kozvetito', lastName:'Kiss', firstName:'Kata', email:'kata.kozvetito', accountType:'agent'},
  {key:'gabor-kozvetito', lastName:'Farkas', firstName:'Gábor', email:'gabor.kozvetito', accountType:'agent'},
  {key:'reka', lastName:'Tóth', firstName:'Réka', email:'reka', accountType:'private'},
  {key:'bence', lastName:'Németh', firstName:'Bence', email:'bence', accountType:'private'},
  {key:'julia', lastName:'Molnár', firstName:'Júlia', email:'julia', accountType:'private'},
  {key:'marton', lastName:'Varga', firstName:'Márton', email:'marton', accountType:'private'},
  {key:'lilla', lastName:'Szabó', firstName:'Lilla', email:'lilla', accountType:'private'},
  {key:'balazs', lastName:'Kiss', firstName:'Balázs', email:'balazs', accountType:'private'}
];
const copy = value => JSON.parse(JSON.stringify(value));
const displayName = user => [user.lastName, user.firstName].filter(Boolean).join(' ');

const propertyExtras = (slot, ownerIndex) => {
 const ageGroup=(slot+ownerIndex)%5;
 const [oldest,newest]=[[2017,2026],[1996,2016],[1986,1995],[1976,1985],[1950,1975]][ageGroup];
 const constructionYear=oldest+(slot*7+ownerIndex*3)%(newest-oldest+1);
 return ({
  condition:['Jó','Új/felújított','Átlagos','Felújítandó'][(slot + ownerIndex) % 4],
  building:(slot + ownerIndex) % 3 === 0 ? 'Panel' : 'Tégla',
  constructionYear, constructionYearExact:constructionYear>1950&&(slot+ownerIndex)%3===0,
  view:['Kertre néző','Utcai','Udvari','Panorámás'][(slot + ownerIndex) % 4],
  ceilingHeight:slot % 2 ? '3 m feletti' : '3 m alatti',
  heatingType:['Gázkazán / cirkó','Távfűtés','Hőszivattyú','Elektromos fűtés','Fűtő klíma'][(slot + ownerIndex) % 5],
  insulated:slot % 3 === 0 ? null : slot % 2 === 0,
  energyRating:['I','G','E','D','C','B','A','A+','A++','A+++'][(slot + ownerIndex) % 10], energyRatingScheme:'2023',
  isAttic:slot % 4 === 0,
  airConditioning:slot % 2 === 0, solarPanels:slot % 3 === 0,
  parkingTypes:slot % 2 ? ['Garázs','Udvari beálló'] : ['Utcai parkolás']
 });
};

// County-specific examples supplement, rather than replace, the original matching scenarios.
// Keep these exact town names aligned with the shared KSH region/location catalogues.
const regionalPlaces = [
  ['HU110', ['district:Budapest:13','district:Budapest:9','district:Budapest:11']],
  ['HU331', ['Kecskemét','Baja','Kiskunfélegyháza']],
  ['HU231', ['Pécs','Komló','Mohács']],
  ['HU332', ['Békéscsaba','Gyula','Orosháza']],
  ['HU311', ['Miskolc','Kazincbarcika','Tiszaújváros']],
  ['HU333', ['Szeged','Hódmezővásárhely','Makó']],
  ['HU211', ['Székesfehérvár','Dunaújváros','Mór']],
  ['HU221', ['Győr','Sopron','Mosonmagyaróvár']],
  ['HU321', ['Debrecen','Hajdúszoboszló','Hajdúsámson']],
  ['HU312', ['Eger','Gyöngyös','Hatvan']],
  ['HU322', ['Szolnok','Jászberény','Karcag']],
  ['HU212', ['Tatabánya','Esztergom','Tata']],
  ['HU313', ['Salgótarján','Balassagyarmat','Pásztó']],
  ['HU120', ['Érd','Solymár','Pilisvörösvár']],
  ['HU232', ['Kaposvár','Siófok','Marcali']],
  ['HU323', ['Nyíregyháza','Mátészalka','Kisvárda']],
  ['HU233', ['Szekszárd','Dombóvár','Paks']],
  ['HU222', ['Szombathely','Kőszeg','Sárvár']],
  ['HU213', ['Veszprém','Pápa','Ajka']],
  ['HU223', ['Zalaegerszeg','Nagykanizsa','Keszthely']]
];
const regionalProfiles = [
  {type:'Lakás', key:'lakas', prices:[20,34,52,78,125,205], budgets:[25,40,60,90,145,230],
    areas:[24,38,56,83,118,162], rooms:[1,1.5,2.5,3,4,5.5],
    labels:['Kompakt garzon','Első saját otthon','Másfél szobánál nagyobb lakás','Tágas családi lakás','Nagy alapterületű lakás','Többgenerációs lakás']},
  {type:'Ház', key:'haz', prices:[28,46,73,110,165,245], budgets:[35,55,85,130,190,280],
    areas:[48,72,104,145,205,280], rooms:[1.5,2.5,3,4.5,6,7.5],
    labels:['Kis kertes ház','Kompakt családi ház','Családi ház kerttel','Tágas kertes otthon','Nagycsaládos otthon','Többgenerációs családi ház']}
];

export function createDemoCatalog(batch = DEFAULT_BATCH) {
  if (typeof batch !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(batch)) {
    throw new Error('A tesztadatcsomag neve 1–32 kisbetűs angol betű, szám vagy kötőjel legyen; betűvel vagy számmal kezdődjön.');
  }
  const keySuffix = batch === DEFAULT_BATCH ? '' : `--${batch}`;
  const titleSuffix = batch === DEFAULT_BATCH ? '' : ` · ${batch}`;
  const users = LEGACY_USERS.map(user => ({...copy(user), accountType:'private'}));
  const fixtures = copy(LEGACY_FIXTURES);
  for (const [ownerIndex, definition] of extraUsers.entries()) {
    const owner = definition.key + keySuffix;
    const firstProperty = `${owner}-budapest-13-1`;
    const firstSearch = `${owner}-budapest-search-1`;
    const kind = definition.accountType === 'agent' || ownerIndex % 2 === 0 ? 'search' : 'property';
    users.push({
      key:owner, lastName:definition.lastName, firstName:definition.firstName,
      email:`${definition.email}${batch === DEFAULT_BATCH ? '' : `+${batch}`}@otthonra.local`,
      phone:`+36 30 555 ${String(111 + ownerIndex).padStart(4,'0')}`,
      accountType:definition.accountType,
      active:{kind, key:kind === 'search' ? firstSearch : firstProperty}
    });
    const add = (key, kind, input) => fixtures.push({key:`${owner}-${key}`, owner, kind, input});
    const extras = slot => propertyExtras(slot, ownerIndex);
    for (const district of [13,2]) {
      for (let index = 0; index < 4; index++) {
        const wholeRooms = 2 + index % 2, halfRooms = index % 2;
        add(`budapest-${district}-${index + 1}`, 'property', {
          ...copy(propertyDefaults), ...extras(index + (district === 2 ? 4 : 0)),
          title:`Teszt · ${district === 13 ? 'Újlipótvárosi' : 'Budai'} otthon ${ownerIndex + 1}/${index + 1}${titleSuffix}`,
          city:'Budapest', district:district === 13 ? 'XIII.' : 'II.', locationId:`district:Budapest:${district}`,
          neighborhood:district === 13 ? 'Újlipótváros' : 'Rózsadomb',
          price:(district === 13 ? 65_000_000 : 79_000_000) + index * 3_000_000 + ownerIndex * 500_000,
          area:(district === 13 ? 60 : 66) + index * 4 + ownerIndex,
          wholeRooms, halfRooms, rooms:wholeRooms + halfRooms / 2, floor:index + 1,
          balcony:true, elevator:true,
          description:fictional + 'Változatos fűtéssel, parkolási lehetőségekkel és külön megadott egész- és félszobákkal kipróbálható budapesti otthon.'
        });
      }
    }
    for (const [index,city] of ['Debrecen','Hajdúsámson'].entries()) {
      add(`debrecen-${index + 1}`, 'property', {
        ...copy(propertyDefaults), ...extras(index + 8),
        title:`Teszt · ${city} környéki lakás ${ownerIndex + 1}${titleSuffix}`,
        city, district:'', locationId:`city:${city}`, neighborhood:city === 'Debrecen' ? 'Nagyerdő' : 'Sámsonkert',
        price:54_000_000 + ownerIndex * 1_000_000 + index * 2_000_000,
        area:58 + ownerIndex + index * 3, wholeRooms:3, halfRooms:0, rooms:3, floor:index + 1,
        balcony:true, elevator:index === 0,
        description:fictional + 'A város és környéke csoport, illetve a több településes keresés kipróbálásához készült lakás.'
      });
    }
    for (const [index,city] of ['Solymár','Pilisvörösvár'].entries()) {
      add(`house-${index + 1}`, 'property', {
        ...copy(propertyDefaults), ...extras(index + 10), building:'Tégla', type:'Ház', floor:null,
        title:`Teszt · Kertes ház ${city} településen ${ownerIndex + 1}${titleSuffix}`,
        city, district:'', locationId:`city:${city}`,
        price:112_000_000 + ownerIndex * 2_000_000 + index * 3_000_000,
        area:114 + ownerIndex * 2 + index * 5, lotArea:610 + ownerIndex * 20 + index * 35,
        wholeRooms:4 + index, halfRooms:0, rooms:4 + index, balcony:false, elevator:false,
        description:fictional + 'Telekmérettel megadott családi ház. Az agglomerációs keresésekben sok új, korábban nem értékelt párost biztosít.'
      });
    }
    for (let index = 0; index < 4; index++) {
      const locationIds = [
        ['district:Budapest:13','district:Budapest:2'], ['city:Budapest'],
        ['area:Budapest'], ['district:Budapest:13','district:Budapest:2','city:Solymár']
      ][index];
      add(`budapest-search-${index + 1}`, 'search', {
        ...copy(searchDefaults), title:`Teszt · Budapesti otthont keresek ${ownerIndex + 1}/${index + 1}${titleSuffix}`,
        city:'Budapest', districts:index === 0 ? ['XIII.','II.'] : [], locationIds,
        maxPrice:110_000_000, minArea:45, maxArea:110, minRooms:2, maxRooms:4,
        conditions:index % 2 ? [] : ['Jó','Új/felújított','Átlagos','Felújítandó'],
        buildings:index % 2 ? [] : ['Tégla','Panel'],
        description:fictional + 'A budapesti kerületeket, a teljes várost vagy a városkörnyéki csoportot elfogadó keresés. Péter és a többi felhasználó budapesti lakásai is megfelelhetnek.'
      });
    }
    for (let index = 0; index < 2; index++) {
      add(`buda-search-${index + 1}`, 'search', {
        ...copy(searchDefaults), title:`Teszt · Erkélyes budai lakást keresek ${ownerIndex + 1}/${index + 1}${titleSuffix}`,
        city:'Budapest', districts:['II.'], locationIds:index ? ['district:Budapest:2','district:Budapest:11'] : ['district:Budapest:2'],
        maxPrice:110_000_000, minArea:60, maxArea:100, minRooms:2, maxRooms:4, balcony:true,
        description:fictional + 'Erkélyes budai ingatlanra nyitott keresés, amely a korábbi rózsadombi mintával is összekapcsolható.'
      });
      add(`debrecen-search-${index + 1}`, 'search', {
        ...copy(searchDefaults), title:`Teszt · Debreceni térségben keresek ${ownerIndex + 1}/${index + 1}${titleSuffix}`,
        city:'Debrecen', locationIds:index ? ['city:Debrecen','city:Hajdúsámson','city:Hajdúszoboszló'] : ['area:Debrecen'],
        maxPrice:80_000_000, minArea:50, maxArea:95, minRooms:2, maxRooms:4,
        description:fictional + 'Debrecen és a környező települések lakásaihoz készült keresés, többféle helyszínválasztással.'
      });
    }
    for (let index = 0; index < 4; index++) {
      add(`house-search-${index + 1}`, 'search', {
        ...copy(searchDefaults), title:`Teszt · Agglomerációs családi házat keresek ${ownerIndex + 1}/${index + 1}${titleSuffix}`,
        type:'Ház', city:'Solymár', locationIds:index % 2 ? ['area:Budapest'] : ['city:Solymár','city:Pilisvörösvár'],
        maxPrice:150_000_000, minArea:105, maxArea:180, minRooms:4, maxRooms:7,
        description:fictional + 'Solymári vagy pilisvörösvári családi házra keresett új párosítás, az eredeti házmintákhoz is megfelelő feltételekkel.'
      });
    }
  }
  let pairIndex = 0;
  for (const [regionId, places] of regionalPlaces) {
    for (const profile of regionalProfiles) {
      for (let index = 0; index < profile.prices.length; index++, pairIndex++) {
        const propertyOwnerIndex = pairIndex % extraUsers.length;
        const owner = extraUsers[propertyOwnerIndex].key + keySuffix;
        const searchOwner = extraUsers[(propertyOwnerIndex + 4) % extraUsers.length].key + keySuffix;
        const pairKey = `regional-${regionId.toLowerCase()}-${profile.key}-${index + 1}${keySuffix}`;
        const place = places[index % places.length];
        const locationId = place.startsWith('district:') ? place : `city:${place}`;
        const district = place.startsWith('district:') ? ({13:'XIII.',9:'IX.',11:'XI.'})[place.split(':')[2]] : '';
        const city = district ? 'Budapest' : place;
        const price = profile.prices[index] * 1_000_000;
        const area = profile.areas[index], rooms = profile.rooms[index];
        const house = profile.type === 'Ház';
        const attributes = propertyExtras(index + pairIndex, propertyOwnerIndex);
        const wholeRooms = Math.floor(rooms), halfRooms = (rooms - wholeRooms) * 2;
        fixtures.push({key:`${pairKey}-property`, owner, kind:'property', input:{
          ...copy(propertyDefaults), ...attributes,
          title:`Teszt · ${profile.labels[index]} · ${city}${titleSuffix}`,
          city, district, locationId, type:profile.type, price, area, rooms, wholeRooms, halfRooms,
          building:house ? 'Tégla' : attributes.building,
          floor:house ? null : index % 6,
          lotArea:house ? 240 + index * 215 : null,
          balcony:!house && index % 2 === 1, elevator:!house && index >= 3,
          description:fictional + 'A régiós tesztkínálat különböző árú, méretű és szobaszámú otthonainak egyike. A hozzá illeszkedő keresés másik felhasználóhoz tartozik.'
        }});
        fixtures.push({key:`${pairKey}-search`, owner:searchOwner, kind:'search', input:{
          ...copy(searchDefaults),
          title:`Teszt · ${profile.labels[index]} keresése · ${city}${titleSuffix}`,
          city, districts:district ? [district] : [], type:profile.type,
          locationIds:index % 2 ? places.map(value=>value.startsWith('district:') ? value : `city:${value}`) : [locationId],
          minPrice:index % 3 === 0 ? null : Math.max(1,profile.prices[index] - (house ? 12 : 8)) * 1_000_000,
          maxPrice:profile.budgets[index] * 1_000_000,
          minArea:Math.max(15,area - (house ? 12 : 8)),
          maxArea:index % 3 === 2 ? null : area + (house ? 25 : 16),
          minRooms:Math.max(1,rooms - 0.5), maxRooms:index % 2 ? null : rooms + 1,
          conditions:index % 3 === 0 ? [attributes.condition] : [],
          heatingTypes:index % 3 === 1 ? [attributes.heatingType] : [],
          description:fictional + 'Önálló régiós keresési példa változatos költségkerettel, méret- és szobaigénnyel. A nyitott felső korlátok és a több településes keresés is kipróbálható.'
        }});
        if(index>=4){
          const original=fixtures.at(-1);
          fixtures.push({...copy(original),key:`${pairKey}-search-focused`,input:{...copy(original.input),
            title:`Teszt · ${profile.labels[index]} · célzott keresés · ${city}${titleSuffix}`,
            maxPrice:original.input.maxPrice+5_000_000,minArea:original.input.minArea+2,
            minEnergyRating:attributes.energyRating,
            description:fictional+'Célzottabb régiós keresés a bővebb kezdőoldali kínálathoz; a jelenlegi energetikai minimum is kipróbálható.'}});
        }
      }
    }
  }
  // A separate, isolated pair makes the real rejection-feedback path easy to try.
  // These accounts do not participate in the normal regional owner rotation.
  const seller = 'feedbackseller' + keySuffix, buyer = 'feedbackbuyer' + keySuffix;
  const propertyKey = 'feedback-demo-property' + keySuffix, searchKey = 'feedback-demo-search' + keySuffix;
  users.push(
    {key:seller,lastName:'Teszt', firstName:'Péter',email:`visszajelzes-elado${batch === DEFAULT_BATCH ? '' : `+${batch}`}@otthonra.local`,phone:'+36 30 555 0201',accountType:'private',active:{kind:'property',key:propertyKey}},
    {key:buyer,lastName:'Teszt', firstName:'Anna',email:`visszajelzes-kereso${batch === DEFAULT_BATCH ? '' : `+${batch}`}@otthonra.local`,phone:'+36 30 555 0202',accountType:'private',active:{kind:'search',key:searchKey}}
  );
  fixtures.push(
    {key:propertyKey,owner:seller,kind:'property',input:{...copy(propertyDefaults),title:'Visszajelzés-próba · Tisza-tavi nyaraló' + titleSuffix,
      city:'Abádszalók',district:'',locationId:'city:Abádszalók',type:'Nyaraló',price:42_000_000,area:60,rooms:3,wholeRooms:3,halfRooms:0,
      floor:null,condition:'Jó',building:'Tégla',balcony:false,elevator:false,
      description:fictional + 'A visszajelzés kipróbálására szolgáló nyaraló. A keresői tesztfiókban az első elutasítás után megjelenik a kérdés.'}},
    {key:searchKey,owner:buyer,kind:'search',input:{...copy(searchDefaults),title:'Visszajelzés-próba · Nyaralót keresek' + titleSuffix,
      city:'Abádszalók',locationIds:['city:Abádszalók'],type:'Nyaraló',maxPrice:50_000_000,minArea:50,maxArea:80,minRooms:2,maxRooms:4,
      description:fictional + 'Az első Nem az igazi gombbal azonnal kipróbálható a visszajelzési ablak.'}}
  );
  // Named workspaces contain real test activity immediately after a
  // startup seed. The optional API importer still imports these profiles only.
  const activityUsers = [
    {key:'activitybuyer',lastName:'Teszt', firstName:'Dóra',email:'aktivitas-kereso',accountType:'private',activeKind:'search'},
    {key:'activityseller',lastName:'Teszt', firstName:'Áron',email:'aktivitas-elado',accountType:'private',activeKind:'property'},
    {key:'activityagent',lastName:'Teszt', firstName:'Nóra',email:'aktivitas-ingatlanos',accountType:'agent',activeKind:'search'}
  ];
  const activityKey = key => key + keySuffix;
  for (const [index, definition] of activityUsers.entries()) {
    const owner=activityKey(definition.key);
    users.push({key:owner,lastName:definition.lastName,firstName:definition.firstName,email:`${definition.email}${batch === DEFAULT_BATCH ? '' : `+${batch}`}@otthonra.local`,
      phone:`+36 30 555 03${index+1}0`,accountType:definition.accountType,startingCredits:500,
      active:{kind:definition.activeKind,key:activityKey(`${definition.key}-${definition.activeKind}-1`)}});
    for (const number of [1,2]) {
      fixtures.push({key:activityKey(`${definition.key}-property-${number}`),owner,kind:'property',input:{...copy(propertyDefaults),
        title:`Aktivitás-próba · ${displayName(definition)} ${number}. lakása${titleSuffix}`,city:'Budapest',district:'XIII.',locationId:'district:Budapest:13',
        neighborhood:'Újlipótváros',price:68_000_000+(number-1)*4_000_000,area:62+(number-1)*6,rooms:3,wholeRooms:3,halfRooms:0,
        floor:2,balcony:true,elevator:true,description:fictional+'Előkészített érdeklődésekkel és értesítésekkel kipróbálható lakás.'}});
      fixtures.push({key:activityKey(`${definition.key}-search-${number}`),owner,kind:'search',input:{...copy(searchDefaults),
        title:`Aktivitás-próba · ${displayName(definition)} ${number}. keresése${titleSuffix}`,city:'Budapest',districts:['XIII.'],locationIds:['district:Budapest:13'],
        maxPrice:100_000_000,minArea:40,minRooms:2,description:fictional+'Előkészített beérkező érdeklődésekhez és profilváltó értesítésekhez tartozó keresés.'}});
    }
  }
  Object.assign(fixtures.find(item=>item.key===activityKey('activitybuyer-search-1')).input,
    {maxPrice:80_000_000,minArea:65,minRooms:3,conditions:['Jó','Új/felújított']});
  Object.assign(fixtures.find(item=>item.key===activityKey('activityagent-search-1')).input,
    {maxPrice:90_000_000,minArea:60,minRooms:2.5});
  for(const [index,definition] of extraUsers.entries())Object.assign(fixtures.find(item=>item.key===`${definition.key+keySuffix}-budapest-search-4`).input,
    {maxPrice:[50,60,65,68,72,80,95,105,130][index]*1_000_000,
      minArea:[40,50,62,70,80,90,55,65,75][index],minRooms:[2,2.5,3,3.5,4,4.5,2,3,4][index],maxRooms:null});
  const activityScenarios = [
    {key:'activity-buyer-incoming',property:'activityseller-property-1',search:'activitybuyer-search-1',actors:['property']},
    {key:'activity-seller-incoming',property:'activityseller-property-1',search:'activityagent-search-1',actors:['search']},
    {key:'activity-seller-inactive',property:'activitybuyer-property-1',search:'activityseller-search-1',actors:['property'],readIncoming:true},
    {key:'activity-buyer-read',property:'activityagent-property-1',search:'activitybuyer-search-1',actors:['property'],readIncoming:true},
    {key:'activity-agent-incoming',property:'activitybuyer-property-1',search:'activityagent-search-1',actors:['property'],readIncoming:true},
    {key:'activity-buyer-seller-match',property:'activityseller-property-2',search:'activitybuyer-search-2',actors:['property','search'],
      propertyMessage:'Szia Dóra! Szívesen egyeztetek egy időpontot a lakás megtekintésére.',searchMessage:'Szia Áron! Köszönöm, beszéljük meg a részleteket!'},
    {key:'activity-buyer-agent-match',property:'activitybuyer-property-2',search:'activityagent-search-2',actors:['property','search'],
      propertyMessage:'Szia Nóra! Az ingatlanom illik a keresésedhez, egyeztessünk!',searchMessage:'Szia Dóra! Köszönöm a megkeresést, érdekelnek a részletek.'}
  ].map(item=>({...item,allowApproximate:true,key:activityKey(item.key),property:activityKey(item.property),search:activityKey(item.search)}));
  // Sixty additional one-sided interests per active activity workspace make
  // pending inboxes and their fifty-row pagination immediately testable.
  for (let number=1; number<=60; number++) {
    const counterpart=(original,privateOnly=false)=>number%5===0?original:(privateOnly?extraUsers.filter(user=>user.accountType==='private'):extraUsers)[(number-1)%(privateOnly?6:9)].key;
    const home=(key,owner)=>({key:activityKey(key),owner:activityKey(owner),kind:'property',input:{...copy(propertyDefaults),...propertyExtras(number,number%9),
      title:'',city:'Budapest',district:'XIII.',locationId:'district:Budapest:13',neighborhood:'Újlipótváros',
      price:52_000_000+(number*7%22)*2_000_000,area:40+(number*3%26)*2,wholeRooms:2+number%3,halfRooms:number%2,rooms:2+number%3+(number%2)/2,
      floor:1+number%7,balcony:number%4!==0,elevator:number%3!==0,
      description:fictional+['A nappaliba délután süt be a nap; munkába indulva minden elérhető gyalog.','A külön nyíló szobákból az egyik most dolgozószobaként működik.','Kisebb felújítással saját ízlésre alakítható, jó elosztású lakás.','Szerettem itt lakni, de a család bővülése miatt nagyobb otthonba költözünk.'][number%4]}});
    const buyerHome=home(`activityseller-buyer-property-${number}`,counterpart('activityseller'));
    const agentHome=home(`activitybuyer-agent-property-${number}`,counterpart('activitybuyer',true));
    const displayedCap=[45,55,65,68,72,80,95,120][number%8]*1_000_000;
    const sellerSearch={key:activityKey(`activitybuyer-seller-search-${number}`),owner:activityKey(number===1?'activitybuyer':counterpart('activitybuyer')),kind:'search',input:{...copy(searchDefaults),
      title:'',city:'Budapest',districts:['XIII.'],locationIds:['district:Budapest:13'],
      maxPrice:displayedCap+(number%4===0?10_000_000:0),publicMaxPrice:number%4===0?displayedCap:null,
      minArea:[35,50,62,70,80,95][number%6],minRooms:[1,2,3,3.5,4,5][number%6],
      conditions:number%3===0?['Új/felújított']:[],buildings:number%4===0?['Panel']:[],floors:number%5===0?[3,4]:[],
      ...(number%10===0?{higherFloorWithElevator:true}:{}),
      description:fictional+['Olyan lakást keresek, ahol hosszú távra tervezhetek, és egy dolgozósarok is elfér.','Közelebb költöznék a munkámhoz; az önálló szobák fontosabbak, mint a friss festés.','Első közös otthonunkat keressük, jó közlekedéssel és élhető szobákkal.','A méretben tudok engedni, ha a környék és az elosztás igazán megtetszik.'][number%4]}};
    if(number===1)Object.assign(sellerSearch.input,{maxPrice:100_000_000,publicMaxPrice:null,minArea:40,minRooms:2});
    fixtures.push(buyerHome,sellerSearch,agentHome);
    activityScenarios.push(
      {key:activityKey(`activity-buyer-pending-${number}`),property:buyerHome.key,search:activityKey('activitybuyer-search-1'),actors:['property'],allowApproximate:true},
      {key:activityKey(`activity-seller-pending-${number}`),property:activityKey('activityseller-property-1'),search:sellerSearch.key,actors:['search'],allowApproximate:true},
      {key:activityKey(`activity-agent-pending-${number}`),property:agentHome.key,search:activityKey('activityagent-search-1'),actors:['property'],allowApproximate:true}
    );
  }
  // The long inboxes above use several owned profiles as counterparties.
  // Give additional owned profiles their own unanswered interests as well,
  // without multiplying accounts or rebuilding the existing activity graph.
  const additionalInboxes=[
    ['buyer-second','activitybuyer-search-2',['activityseller-property-1','activityseller-buyer-property-1','activityagent-property-2'],'property'],
    ['buyer-third','activitybuyer-seller-search-1',['activityseller-property-2','activityseller-buyer-property-2','activityagent-property-2'],'property'],
    ['seller-second','activityseller-property-2',['activitybuyer-search-1','activitybuyer-seller-search-4','activityagent-search-1'],'search'],
    ['seller-third','activityseller-buyer-property-10',['activitybuyer-seller-search-2','activitybuyer-seller-search-3','activityagent-search-1'],'search'],
    ['agent-second','activityagent-search-2',['activityseller-property-1','activityseller-property-2','activityseller-buyer-property-4','activityseller-buyer-property-5','activitybuyer-property-1','activitybuyer-agent-property-1'],'property']
  ];
  for(const [name,recipient,counterparts,actor] of additionalInboxes){
    counterparts.forEach((counterpart,index)=>activityScenarios.push({
      key:activityKey(`activity-${name}-incoming-${index+1}`),
      property:activityKey(actor==='property'?counterpart:recipient),
      search:activityKey(actor==='property'?recipient:counterpart),actors:[actor],allowApproximate:true
    }));
  }
  // The active buyer and seller have sent interests to nine different people,
  // independently of the already prepared incoming requests and mutual chats.
  for(const [index,definition] of extraUsers.entries()){
    const owner=definition.key+keySuffix;
    activityScenarios.push(
      {key:activityKey(`activity-buyer-outgoing-${index+1}`),property:`${owner}-budapest-13-${index===0?2:1}`,search:activityKey('activitybuyer-search-1'),actors:['search'],allowApproximate:true},
      {key:activityKey(`activity-seller-outgoing-${index+1}`),property:activityKey('activityseller-property-1'),search:`${owner}-budapest-search-4`,actors:['property'],allowApproximate:true}
    );
  }
  // Both default workspaces already have several live conversations with
  // different people. Earlier one-sided requests remain useful history;
  // the connection rule hides those that can no longer be answered.
  const conversations=[
    ['buyer-reka','reka-budapest-13-3','activitybuyer-search-1',4,false,true,
      'Szia Dóra! Megnéztem az elképzeléseidet, nálunk a harmadik szoba dolgozóként működik.',
      'Szia Réka! Ez jól hangzik, szombaton meg tudnám nézni a lakást.'],
    ['buyer-bence','bence-budapest-13-3','activitybuyer-search-1',45,true,false,
      'Szia Dóra! A lakás csendes udvarra néz. Küldhetek még képet a nappaliról?',
      'Köszönöm Bence, a fényviszonyokra kíváncsi lennék!'],
    ['buyer-julia','julia-budapest-13-3','activitybuyer-search-1',180,false,false,
      'Szia! Jövő hét elején délután is meg tudom mutatni az ingatlant.',
      'Szia Júlia! A kedd délután megfelelő lenne, egyeztessünk telefonon.'],
    ['seller-marton','activityseller-property-1','marton-budapest-search-1',12,true,false,
      'Szia Márton! A lakásomban külön nyílik a két háló, és közel van a villamos.',
      'Szia Áron! Pont ilyen elosztást keresek. Mikor lehetne megnézni?'],
    ['seller-lilla','activityseller-property-1','lilla-budapest-search-1',80,false,true,
      'Szia Lilla! A hirdetésben szereplő lakás még elérhető, rugalmasan mutatom.',
      'Szia Áron! Köszönöm, péntek délután ráérnék egy megtekintésre.'],
    ['seller-balazs','activityseller-property-1','balazs-budapest-search-1',1440,false,false,
      'Szia Balázs! A környéken több park is van, és a lakás azonnal költözhető.',
      'Szia Áron! Érdekelne, írjuk össze a megtekintés előtt a kérdéseket.']
  ];
  const conversationKey=key=>key.startsWith('activity')?activityKey(key):key.replace(/^(reka|bence|julia|marton|lilla|balazs)-/,(_,owner)=>owner+keySuffix+'-');
  for(const [key,property,search,minutesAgo,propertyMessageRead,searchMessageRead,propertyMessage,searchMessage] of conversations)
    activityScenarios.push({key:activityKey('activity-chat-'+key),property:conversationKey(property),search:conversationKey(search),
      actors:['property','search'],allowApproximate:true,minutesAgo,propertyMessageRead,searchMessageRead,propertyMessage,searchMessage});

  const byKey=new Map(fixtures.map(item=>[item.key,item]));
  const matched=activityScenarios.filter(item=>item.actors.length===2);
  const blocked=(property,search)=>matched.some(item=>{
    const previousProperty=byKey.get(item.property),previousSearch=byKey.get(item.search);
    return item.property===property.key&&previousSearch.owner===search.owner
      || item.search===search.key&&previousProperty.owner===property.owner;
  });
  // Keep the existing fifty-row inbox pagination examples after some of their
  // former senders became contacts. Reuse unused, compatible catalog profiles.
  const activityParticipants=new Set([...extraUsers.map(user=>activityKey(user.key)),...activityUsers.map(user=>activityKey(user.key))]);
  for(const [ownerKey,target] of [['activitybuyer',62],['activityseller',61]]){
    const user=users.find(item=>item.key===activityKey(ownerKey)),active=byKey.get(user.active.key);
    const pairFor=candidate=>active.kind==='property'?[active,candidate]:[candidate,active];
    const pending=()=>activityScenarios.filter(item=>item.actors.length===1&&item.actors[0]!==active.kind
      && item[active.kind==='property'?'property':'search']===active.key
      && !blocked(byKey.get(item.property),byKey.get(item.search))).length;
    let number=0;
    for(const candidate of fixtures){
      if(pending()>=target)break;
      if(candidate.kind===active.kind||candidate.owner===user.key||!activityParticipants.has(candidate.owner)||candidate.input.type!=='Lakás'||candidate.input.city!=='Budapest')continue;
      const location=candidate.kind==='property'?candidate.input.locationId:candidate.input.locationIds;
      if(candidate.kind==='property'?location!=='district:Budapest:13':!location?.some(id=>['district:Budapest:13','city:Budapest','area:Budapest'].includes(id)))continue;
      const [property,search]=pairFor(candidate);
      if(blocked(property,search)||activityScenarios.some(item=>item.property===property.key&&item.search===search.key))continue;
      // These replacement cases use broad base searches or ordinary flats;
      // both independent matching implementations validate every pair below.
      activityScenarios.push({key:activityKey(`activity-${ownerKey}-replacement-${++number}`),property:property.key,search:search.key,
        actors:[candidate.kind],allowApproximate:true});
    }
    if(pending()!==target)throw new Error('Insufficient independent pending activity profiles.');
  }
  // Expired requests remain visible below the live inbox without inventing
  // another contact, another account, or an answered pair. A timely seen
  // request keeps its original charge; unseen charged requests get the normal
  // refund receipt during seed construction, before the serving instance starts.
  const expiredRequests=[
    ['buyer-active-unseen','activitybuyer-agent-property-4','activitybuyer-search-1','property',16,false],
    ['buyer-active-seen','activitybuyer-agent-property-11','activitybuyer-search-1','property',18,true],
    ['buyer-second-unseen','reka-budapest-13-1','activitybuyer-search-2','property',22,false],
    ['buyer-second-seen','bence-budapest-13-1','activitybuyer-search-2','property',24,true],
    ['seller-active-unseen','activityseller-property-1','julia-budapest-search-1','search',17,false],
    ['seller-active-seen','activityseller-property-1','julia-budapest-search-2','search',19,true],
    ['seller-second-unseen','activityseller-property-2','reka-budapest-search-1','search',21,false],
    ['seller-second-seen','activityseller-property-2','bence-budapest-search-1','search',23,true]
  ];
  for(const [key,property,search,actor,daysAgo,recipientSeen] of expiredRequests){
    const propertyKey=conversationKey(property),searchKey=conversationKey(search);
    if(blocked(byKey.get(propertyKey),byKey.get(searchKey))||activityScenarios.some(item=>item.property===propertyKey&&item.search===searchKey))
      throw new Error('Expired fixture requests must be independent unanswered pairs.');
    activityScenarios.push({key:activityKey('activity-expired-'+key),property:propertyKey,search:searchKey,
      actors:[actor],allowApproximate:true,minutesAgo:daysAgo*24*60,recipientSeen,readIncoming:recipientSeen});
  }
  // Keep the active seller's and buyer's outgoing lists useful too. These
  // already-existing pairs target independent agent accounts, so their reply
  // states cannot be hidden by a previous contact with another owned profile.
  for(const [role,actor] of [['buyer','search'],['seller','property']]){
    const cases=[
      [1,{minutesAgo:5*1440,rejectedBy:actor==='search'?'property':'search',recipientSeen:true,readIncoming:true}],
      [2,{minutesAgo:16*1440,recipientSeen:false,readIncoming:false}],
      [3,{minutesAgo:18*1440,recipientSeen:true,readIncoming:true}]
    ];
    for(const [number,history] of cases){
      const request=activityScenarios.find(item=>item.key===activityKey(`activity-${role}-outgoing-${number}`));
      if(!request||blocked(byKey.get(request.property),byKey.get(request.search)))throw new Error('Outgoing state fixtures need an independent existing pair.');
      Object.assign(request,history);
    }
  }
  // Every TEST account can try selling and searching land without changing its
  // active profile, prepared activity, credits or stable earlier fixture IDs.
  const landLocations=[...new Map(DEMO_PUBLIC_ADDRESSES.filter(address=>!address.scenario).map(address=>[address.locationId,address])).values()];
  for(const [ownerIndex,user] of users.entries()){
    const legacyOwner=LEGACY_USERS.some(original=>original.key===user.key),landKeySuffix=legacyOwner?'':keySuffix,landTitleSuffix=legacyOwner?'':titleSuffix;
    for(let index=0;index<2;index++){
      const slot=ownerIndex*2+index,address=landLocations[slot%landLocations.length],area=[640,1180,2750,5400,12400,28000][slot%6];
      const landType=LAND_TYPE_OPTIONS[slot%LAND_TYPE_OPTIONS.length],landPosition=LAND_POSITION_OPTIONS[slot%LAND_POSITION_OPTIONS.length],landZone=LAND_ZONE_OPTIONS[slot%LAND_ZONE_OPTIONS.length].value;
      const status=offset=>['plot','street','none',''][Math.floor(slot/2+offset)%4];
      const maxBuildability=[30,40,0,null,15,60,80,5][slot%8],maxBuildingHeight=[4.5,7.5,0,null,12,16,6,9.5][slot%8];
      const key=`land-${user.key.replace(keySuffix,'')}-${index+1}${landKeySuffix}`;
      const property=normalizePropertyLand({...copy(propertyDefaults),type:'Telek',city:address.city,district:address.district||'',locationId:address.locationId,
        title:`${address.city}: ${area} m² ${landType.toLocaleLowerCase('hu')}${landTitleSuffix}`,price:[8,14,25,39,68,95][slot%6]*1_000_000,area,
        landType,landPosition,landZone,maxBuildability,maxBuildingHeight,landElectricity:status(0),landWater:status(1),landGas:status(2),landSewer:status(3),images:[],
        description:fictional+`${area} m²-es ${landType.toLocaleLowerCase('hu')}. A feltüntetett övezet, beépíthetőség és közműállapot kizárólag kitalált tesztpélda; a forráscím nem valódi eladó telket jelöl.`});
      delete property.constructionAge;
      fixtures.push({key:key+'-property',owner:user.key,kind:'property',input:property});
      fixtures.push({key:key+'-search',owner:user.key,kind:'search',input:normalizeSearchLand({...copy(searchDefaults),type:'Telek',city:address.city,locationIds:[address.locationId],
        title:`${address.city}: ${landType.toLocaleLowerCase('hu')} érdekel ${Math.round(area*.8)} m²-től${landTitleSuffix}`,
        minArea:Math.round(area*.8),maxArea:index?area*2:null,maxPrice:property.price+10_000_000,
        landTypes:index?[landType,LAND_TYPE_OPTIONS[(slot+1)%LAND_TYPE_OPTIONS.length]]:[landType],landPositions:[landPosition],landZones:index?[]:[landZone],
        minBuildability:index?null:maxBuildability,minBuildingHeight:index?null:maxBuildingHeight,
        landElectricityOptions:property.landElectricity?[property.landElectricity]:[],landWaterOptions:index?['plot','street']:[],landGasOptions:[],landSewerOptions:property.landSewer?[property.landSewer]:[],
        description:fictional+'Telekkeresés önálló terület-, övezeti és közműigényekkel; lakóingatlanra vonatkozó szoba- vagy épületfeltételek nélkül.'})});
    }
  }
  const landProperties=fixtures.filter(item=>item.kind==='property'&&item.input.type==='Telek');
  const accountTypes=new Map(users.map(user=>[user.key,user.accountType]));
  const landSearches=fixtures.filter(item=>item.kind==='search'&&item.input.type==='Telek'),propertyToSearch=Array(landProperties.length).fill(-1);
  const assignLandSearch=(searchIndex,visited)=>{
    const request=landSearches[searchIndex];
    for(let offset=0;offset<landProperties.length;offset++){
      const targetIndex=(searchIndex+2+offset)%landProperties.length,property=landProperties[targetIndex];
      if(visited.has(targetIndex)||property.owner===request.owner||accountTypes.get(property.owner)==='agent'&&accountTypes.get(request.owner)==='agent')continue;
      visited.add(targetIndex);
      if(propertyToSearch[targetIndex]===-1||assignLandSearch(propertyToSearch[targetIndex],visited)){propertyToSearch[targetIndex]=searchIndex;return true;}
    }
    return false;
  };
  for(let index=0;index<landSearches.length;index++)if(!assignLandSearch(index,new Set()))throw new Error('Every fictional land listing needs a compatible foreign counterpart.');
  for(const [index,item] of landSearches.entries()){
    const target=landProperties[propertyToSearch.indexOf(index)].input;
    Object.assign(item.input,{city:target.city,locationIds:[target.locationId],title:`${target.city}: ${target.landType.toLocaleLowerCase('hu')} ${index%2?'rugalmas feltételekkel':'megadott övezetben'}${LEGACY_USERS.some(user=>user.key===item.owner)?'':titleSuffix}`,
      minArea:Math.round(target.area*.8),maxArea:index%2?target.area*2:null,maxPrice:target.price+10_000_000,
      landTypes:index%2?[target.landType,LAND_TYPE_OPTIONS[(LAND_TYPE_OPTIONS.indexOf(target.landType)+1)%LAND_TYPE_OPTIONS.length]]:[target.landType],landPositions:[target.landPosition],landZones:index%2?[]:[target.landZone],
      minBuildability:index%2?null:target.maxBuildability,minBuildingHeight:index%2?null:target.maxBuildingHeight,
      landElectricityOptions:target.landElectricity?[target.landElectricity]:[],landWaterOptions:target.landWater?(index%2&&['plot','street'].includes(target.landWater)?['plot','street']:[target.landWater]):[],landGasOptions:[],landSewerOptions:target.landSewer?[target.landSewer]:[]});
  }
  // Every listing uses a sourced real publicly mapped address, never a fake
  // street or invented house number. The seed retains explicit SYNTHETIC
  // provenance because the listing itself is fictional; no Google calls occur.
  let houseNumber = 0;
  for (const fixture of fixtures.filter(item => item.kind === 'property')) {
    const input=fixture.input;
    houseNumber++;
    Object.assign(input, fixtureAddress(input,undefined,houseNumber));
    if(input.type==='Telek'){Object.assign(input,normalizePropertyLand(input,{strict:true}));delete input.constructionAge;continue;}
    input.condition=normalizeCondition(input.condition,{strict:true});
    if(!input.condition)throw new Error(`Missing condition in fictional property ${fixture.key}.`);
    if(['Lakás','Üzlethelyiség'].includes(input.type)){
      // All hosted fixtures use precise floors. Keep existing floors and add a
      // plausible top floor; an attic is on the building's top level.
      input.floor ??= 0;
      input.buildingFloors=input.isAttic===true?Math.max(0,Math.ceil(input.floor)):
        Math.max(0,Math.ceil(input.floor))+1+houseNumber%3;
    }else{
      input.floor=null; input.buildingFloors=null;
      if(['Ház','Telek'].includes(input.type))input.isAttic=null;
    }
  }
  const fixture = key => fixtures.find(item => item.key === key);
  // This pair deliberately matches the buyer's private budget while exceeding
  // the public cap. Neither the title nor public description discloses it.
  const budgetPair = DEMO_PUBLIC_BUDGET_SCENARIO;
  Object.assign(fixture(budgetPair.property.replace(/-property$/,keySuffix+'-property')).input, {
    price:budgetPair.propertyPrice, title:'Teszt · Publikus keretes debreceni lakás'+titleSuffix
  });
  Object.assign(fixture(budgetPair.search.replace(/-search$/,keySuffix+'-search')).input, {
    maxPrice:budgetPair.privateMaximum, publicMaxPrice:budgetPair.publicMaximum,
    title:'Teszt · Alkupozíciót védő keresés Debrecenben'+titleSuffix
  });
  const venkert = fixture(`reka${keySuffix}-debrecen-1`);
  const sestakert = fixture(`bence${keySuffix}-debrecen-1`);
  Object.assign(venkert.input, {neighborhood:'Vénkert', hideStreet:false, hideHouseNumber:true, ...fixtureAddress(venkert.input,'Vénkert'),
    title:'Teszt · Vénkerti lakás · szintetikus címpont' + titleSuffix,
    description:fictional + 'Szintetikus teszthirdetés valós, nyilvános épületcím és térképi forráspont alapján Vénkertben; nem Google által ellenőrzött valódi ingatlanhirdetés.'});
  Object.assign(sestakert.input, {neighborhood:'Sestakert', hideStreet:false, hideHouseNumber:true, ...fixtureAddress(sestakert.input,'Sestakert'),
    title:'Teszt · Sestakerti lakás · szintetikus címpont' + titleSuffix,
    description:fictional + 'Szintetikus teszthirdetés valós, nyilvános épületcím és térképi forráspont alapján Sestakertben; nem Google által ellenőrzött valódi ingatlanhirdetés.'});
  Object.assign(fixture(`julia${keySuffix}-debrecen-search-1`).input, {
    title:'Teszt · Vénkert vagy Sestakert' + titleSuffix,
    locationIds:[DEMO_NEIGHBORHOOD_SCENARIO.venkertId, DEMO_NEIGHBORHOOD_SCENARIO.sestakertId],
    description:fictional + 'A két városrész bármelyike megfelelő. A városrészhatárok közelítő keresési területek.'
  });
  Object.assign(fixture(`marton${keySuffix}-debrecen-search-1`).input, {
    title:'Teszt · Vénkert vagy Hajdúsámson' + titleSuffix,
    locationIds:[DEMO_NEIGHBORHOOD_SCENARIO.venkertId, 'city:Hajdúsámson'],
    description:fictional + 'Vénkerti tesztlakás vagy bármely hajdúsámsoni lakás megfelelő; a sestakerti minta kívül esik a keresésen.'
  });
  Object.assign(fixture(`julia${keySuffix}-debrecen-search-2`).input, {
    title:'Teszt · Böszörményi út vagy Egyetem sugárút' + titleSuffix,
    locationIds:[DEMO_STREET_SCENARIO.firstId, DEMO_STREET_SCENARIO.secondId],
    description:fictional + 'Két konkrét debreceni közterület bármelyike megfelelő; a város többi utcája kívül esik a keresésen.'
  });
  Object.assign(fixture(`marton${keySuffix}-debrecen-search-2`).input, {
    title:'Teszt · Böszörményi út vagy Hajdúsámson' + titleSuffix,
    locationIds:[DEMO_STREET_SCENARIO.firstId, 'city:Hajdúsámson'],
    description:fictional + 'A debreceni Böszörményi út vagy bármely hajdúsámsoni lakás megfelelő.'
  });
  // Search room bounds are whole-room preferences. Round older fractional
  // examples up before using them in titles; property composition stays exact.
  for (const [index,item] of fixtures.filter(item => item.kind === 'search').entries()) {
    item.input.financing=LEGACY_FIXTURES.some(legacy=>legacy.key===item.key)?'Önerő':['Önerő','Főként önerő','Hitel'][index%3];
    for (const field of ['minRooms','maxRooms']) {
      const value = item.input[field];
      if (value != null) item.input[field] = Math.ceil(value);
    }
  }
  // Titles read like individual advertisements rather than numbered fixture
  // labels. Use only a search's displayed budget, including in the title.
  const preservedTitles=new Set([...LEGACY_FIXTURES.map(item=>item.key),propertyKey,searchKey,
    budgetPair.property.replace(/-property$/,keySuffix+'-property'),budgetPair.search.replace(/-search$/,keySuffix+'-search'),
    `reka${keySuffix}-debrecen-1`,`bence${keySuffix}-debrecen-1`,
    `julia${keySuffix}-debrecen-search-1`,`marton${keySuffix}-debrecen-search-1`,
    `julia${keySuffix}-debrecen-search-2`,`marton${keySuffix}-debrecen-search-2`]);
  for(const [index,item] of fixtures.entries()){
    if(preservedTitles.has(item.key))continue;
    if(item.input.type==='Telek')continue;
    const p=item.input,city=p.city||'Budapest',rooms=String(p.minRooms||p.rooms||2).replace('.',','),area=p.minArea||p.area||50;
    const homeRooms=String(p.rooms).replace('.',',');
    const cap=(p.publicMaxPrice??p.maxPrice)/1_000_000;
    const type=p.type==='Ház'?'családi házat':p.type==='Telek'?'telket':p.type==='Nyaraló'?'nyaralót':p.type==='Üzlethelyiség'?'üzlethelyiséget':'lakást';
    const searches=[
      `${city}: legalább ${rooms} szobás ${type} keresek`,
      `Költöznék: ${city} és egy élhető új otthon`,
      `Első saját otthonomat keresem ${city} környékén`,
      `${area} m² felett keresem a következő otthonomat`,
      `Hosszú távra keresek ${type} ${city} térségében`,
      `Szívesen költöznék ${rooms} szobás otthonba`,
      `${Number.isFinite(cap)&&cap>0?cap+' millióig':'Ésszerű áron'} keresek ${type}`,
      `Új kezdethez keresek otthont: ${city}`,
      `Tágasabb otthonra vágyom ${city} környékén`,
      `Megtalálnám az otthonomat ${city} térségében`,
      `Saját ${type} keresek, legalább ${area} m²-en`,
      `Otthont váltanék: ${rooms} szobára van szükségem`,
      `${city} környékén szeretnék legalább ${area} m²-t`
    ];
    const noun=p.type==='Ház'?'családi ház':p.type==='Nyaraló'?'nyaraló':p.type==='Telek'?'telek':p.type==='Üzlethelyiség'?'üzlethelyiség':'lakás';
    const homes=[
      `${city}: ${homeRooms} szobás ${noun} vár új tulajdonost`,
      `${p.area} m², ahol minden szobának megvan a helye`,
      `${p.balcony?'Erkéllyel':'Jó elosztással'} kínált ${noun} ${city} környékén`,
      `Következő otthonod lehet: ${homeRooms} szoba, ${city}`,
      `${p.condition==='Felújítandó'?'Alakítsd a saját ízlésedre':'Nézd meg ezt az otthont'}: ${p.area} m²`,
      `Csendes hétköznapokhoz kínálom az otthonomat`,
      `${city} egyik otthonos ${homeRooms} szobás ingatlana`,
      `${p.area} m²-es ${noun}, amit érdemes megnézni`,
      `Új lakóra vár ez a ${homeRooms} szobás ${noun}`,
      `${p.balcony?'Reggeli kávé az erkélyen':'Külön szobák, élhető terek'} – ${city}`,
      `Otthonos ${noun}, ${p.area} m² használható térrel`,
      `Továbblépünk, szeretett otthonunk eladó`,
      `${homeRooms} szoba és egy új lehetőség ${city} környékén`
    ];
    p.title=(item.kind==='search'?searches:homes)[index%13]+titleSuffix;
  }
  // Commercial examples extend, rather than replace, the prepared housing and
  // activity graph. Every account receives one listing and one foreign search.
  const commercialProperties=[],commercialSearches=[];
  for(const [index,user] of users.entries()){
    const address=landLocations[index%landLocations.length],suffix=LEGACY_USERS.some(original=>original.key===user.key)?'':keySuffix;
    const input={title:`Eladó ${COMMERCIAL_TYPE_OPTIONS[index%4].toLocaleLowerCase('hu')} üzlethelyiség – ${address.city}, ${user.firstName}${titleSuffix}`,
      type:'Üzlethelyiség',city:address.city,locationId:address.locationId,district:address.district||'',...fixtureAddress(address,undefined,index),
      price:24000000+index*3500000,area:45+index*11,rooms:0,wholeRooms:null,halfRooms:null,condition:['Átlagos','Jó','Új/felújított'][index%3],lotArea:null,constructionYear:null,constructionYearExact:false,
      commercialType:COMMERCIAL_TYPE_OPTIONS[index%4],floor:index%3===0?null:index%3-1,buildingFloors:index%3===0?null:3,
      description:fictional+'Üzlethelyiség saját vállalkozásnak, változatos elhelyezkedéssel és választható épületadatokkal.',images:[photos[index%photos.length]]};
    Object.assign(input,normalizePropertyAttributes(input,{strict:true}));delete input.constructionAge;
    const property={key:`commercial-${index+1}${suffix}-property`,owner:user.key,kind:'property',input};fixtures.push(property);commercialProperties.push(property);
    const search={key:`commercial-${index+1}${suffix}-search`,owner:user.key,kind:'search',input:{}};fixtures.push(search);commercialSearches.push(search);
  }
  const commercialOwners=Array(commercialProperties.length).fill(-1);
  const assignCommercial=(searchIndex,visited)=>{
    for(let offset=0;offset<commercialProperties.length;offset++){
      const target=(searchIndex+1+offset)%commercialProperties.length,property=commercialProperties[target],request=commercialSearches[searchIndex];
      if(visited.has(target)||property.owner===request.owner||accountTypes.get(property.owner)==='agent'&&accountTypes.get(request.owner)==='agent')continue;
      visited.add(target);
      if(commercialOwners[target]===-1||assignCommercial(commercialOwners[target],visited)){commercialOwners[target]=searchIndex;return true;}
    }return false;
  };
  for(let index=0;index<commercialSearches.length;index++)if(!assignCommercial(index,new Set()))throw new Error('Every commercial fixture needs a compatible foreign search.');
  for(const [index,request] of commercialSearches.entries()){
    const target=commercialProperties[commercialOwners.indexOf(index)].input;
    request.input={title:`${target.city}: ${target.area} m² körüli üzlethelyiséget keresek – ${users[index].firstName}${titleSuffix}`,
      type:'Üzlethelyiség',city:target.city,locationIds:[target.locationId],maxPrice:Math.ceil(target.price*1.1),minArea:Math.floor(target.area*.8),maxArea:Math.ceil(target.area*1.2),
      commercialTypes:index%2?[target.commercialType,COMMERCIAL_TYPE_OPTIONS[(COMMERCIAL_TYPE_OPTIONS.indexOf(target.commercialType)+1)%4]]:[target.commercialType],
      minRooms:null,maxRooms:null,floors:[],financing:['Önerő','Főként önerő','Hitel'][index%3],description:fictional+'Üzlethelyiséget keresek a vállalkozásom számára; a felsorolt típusok bármelyike megfelel.'};
    Object.assign(request.input,normalizeSearchAttributes(request.input,{strict:true}));
  }

  // Named lifecycle workspaces preserve earlier IDs, addresses and selections.
  const lifecycleScenarios=[];
  const lifecycleClone=(source,key,owner,title,extra={})=>{
    const original=fixtures.find(item=>item.key===activityKey(source))||fixtures.find(item=>item.key===conversationKey(source))||fixtures.find(item=>item.key===source);
    if(!original)throw new Error('Missing lifecycle fixture source: '+source);
    const item={key:activityKey(key),owner:activityKey(owner),kind:original.kind,input:{...copy(original.input),title:title+titleSuffix,...extra}};
    if(item.kind==='property'&&item.input.type==='Nyaraló')Object.assign(item.input,{floor:null,buildingFloors:null,floorIsUpperRange:false,isAttic:null,privateGarden:null});
    fixtures.push(item);return item;
  };
  const buyerLifecycle=lifecycleClone('activitybuyer-search-1','activitybuyer-lifecycle-search','activitybuyer','Kapcsolatkérés-próba · Elutasítás után újragondolható keresés',
    {maxPrice:100_000_000,minArea:40,minRooms:2,conditions:[]});
  const sellerLifecycle=lifecycleClone('activityseller-property-1','activityseller-lifecycle-property','activityseller','Kapcsolatkérés-próba · Elutasítás után újragondolható lakás');
  for(const [index,age] of [5,18].entries()){
    const suffix=age<14?'open':'expired';
    const buyerProperty=lifecycleClone('activityagent-property-2',`lifecycle-buyer-rejected-${suffix}-property`,
      index===0?'activityagent':'daniel-kozvetito',`Kapcsolatkérés-próba · ${age<14?'Még elfogadható':'Már felszabadítható'} ajánlat Dórának`);
    const sellerSearch=lifecycleClone('activityagent-search-2',`lifecycle-seller-rejected-${suffix}-search`,
      index===0?'activityagent':'kata-kozvetito',`Kapcsolatkérés-próba · ${age<14?'Még elfogadható':'Már felszabadítható'} keresés Áronnak`);
    for(const [role,property,search,actor,negativeActor,profile] of [
      ['buyer',buyerProperty.key,buyerLifecycle.key,'property','search',buyerLifecycle.key],
      ['seller',sellerLifecycle.key,sellerSearch.key,'search','property',sellerLifecycle.key]
    ]){
      const key=activityKey(`activity-lifecycle-${role}-rejected-${suffix}`);
      activityScenarios.push({key,property,search,actors:[actor],rejectedBy:negativeActor,
        minutesAgo:age*1440,recipientSeen:true,readIncoming:true,allowApproximate:true});
      lifecycleScenarios.push({key:activityKey(`lifecycle-${role}-rejected-${suffix}`),profile,
        case:age<14?'incoming_rejected_open':'incoming_rejected_expired',activityScenario:key});
    }
  }
  const nadors=DEMO_PUBLIC_ADDRESSES.filter(address=>address.locationId==='district:Budapest:5');
  const nador=nadors.find(address=>address.street==='Nádor utca')||nadors[0];
  if(!nador)throw new Error('The initial-zero scenario requires an archived district-V street.');
  for(const [suffix,enabled] of [['on',true],['off',false]]){
    const search=lifecycleClone('activitybuyer-search-1',`activitybuyer-empty-initial-${suffix}`,'activitybuyer',
      `Még nincs találat · Értesítés ${enabled?'bekapcsolva':'kikapcsolva'}`,
      {type:'Nyaraló',city:'Budapest',districts:['V.'],locationIds:[nador.streetId],maxPrice:100_000_000,minArea:20,minRooms:1,conditions:[]});
    lifecycleScenarios.push({key:activityKey('lifecycle-buyer-empty-initial-'+suffix),profile:search.key,case:'empty_initial',discoveryAlertsEnabled:enabled});
    const property=lifecycleClone(suffix==='on'?'peter-rozsadomb':'activityseller-property-1',
      `activityseller-empty-initial-${suffix}`,'activityseller',`Még nincs kereső · Értesítés ${enabled?'bekapcsolva':'kikapcsolva'}`,
      {type:'Nyaraló',hideStreet:true,hideHouseNumber:true,price:42_000_000,area:62,rooms:3,wholeRooms:3,halfRooms:0});
    lifecycleScenarios.push({key:activityKey('lifecycle-seller-empty-initial-'+suffix),profile:property.key,case:'empty_initial',discoveryAlertsEnabled:enabled});
  }
  const buyerReviewProperty=lifecycleClone('reka-debrecen-1','lifecycle-buyer-review-property','activityagent',
    'Újragondolás-próba · Korábban nem tetsző nyaraló',{type:'Nyaraló',hideStreet:false,hideHouseNumber:true});
  const buyerReviewSearch=lifecycleClone('activitybuyer-search-1','activitybuyer-empty-reviewed-search','activitybuyer',
    'Mindent végignéztem · Korábbi elutasítások újragondolása',
    {type:'Nyaraló',city:'Debrecen',districts:[],locationIds:[DEMO_STREET_SCENARIO.firstId],maxPrice:100_000_000,minArea:20,minRooms:1,conditions:[]});
  const sellerReviewProperty=lifecycleClone('bence-debrecen-1','activityseller-empty-reviewed-property','activityseller',
    'Minden keresőt végignéztem · Korábbi elutasítások újragondolása',{type:'Nyaraló',hideStreet:false,hideHouseNumber:true});
  const sellerReviewSearch=lifecycleClone('activityagent-search-2','lifecycle-seller-review-search','activityagent',
    'Újragondolás-próba · Korábban nem tetsző nyaralókeresés',
    {type:'Nyaraló',city:'Debrecen',districts:[],locationIds:[DEMO_STREET_SCENARIO.secondId],maxPrice:100_000_000,minArea:20,minRooms:1});
  for(const [role,property,search,negativeActor,profile,enabled] of [
    ['buyer',buyerReviewProperty.key,buyerReviewSearch.key,'search',buyerReviewSearch.key,true],
    ['seller',sellerReviewProperty.key,sellerReviewSearch.key,'property',sellerReviewProperty.key,false]
  ])lifecycleScenarios.push({key:activityKey(`lifecycle-${role}-all-judged`),profile,case:'empty_all_judged',
    property,search,negativeActor,minutesAgo:2*1440,discoveryAlertsEnabled:enabled,discoveryNotification:true});
  for(const role of ['buyer','seller']){
    const profile=activityKey(role==='buyer'?'activitybuyer-search-1':'activityseller-property-1');
    for(const [scenario,source] of [['incoming_pending',`activity-${role}-incoming`],['incoming_expired_unseen',`activity-expired-${role}-active-unseen`],['incoming_expired_seen',`activity-expired-${role}-active-seen`]])
      lifecycleScenarios.push({key:activityKey(`lifecycle-${role}-${scenario.replaceAll('_','-')}`),profile,case:scenario,activityScenario:activityKey(source)});
    for(const [scenario,number] of [['outgoing_rejected',1],['outgoing_expired_unseen',2],['outgoing_expired_seen',3],['outgoing_pending',4]])
      lifecycleScenarios.push({key:activityKey(`lifecycle-${role}-${scenario.replaceAll('_','-')}`),profile,case:scenario,
        activityScenario:activityKey(`activity-${role}-outgoing-${number}`)});
  }

  const usedTitles=new Set();
  for(const item of fixtures){
    const p=item.input;
    if(usedTitles.has(p.title)){
      const base=titleSuffix&&p.title.endsWith(titleSuffix)?p.title.slice(0,-titleSuffix.length):p.title;
      const details=[...(!base.includes(p.city)?[p.city]:[]),item.kind==='property'?p.type==='Telek'?`${p.area} m², ${p.landPosition}`:`${p.area} m², ${String(p.rooms).replace('.',',')} szoba`:
        p.type==='Telek'?`${p.minArea??'tetszőleges'} m²-től, ${p.landPositions.join(' vagy ')}`:`${p.minArea??'tetszőleges'} m²-től, ${String(p.minRooms??'tetszőleges').replace('.',',')} szobától`].join(' · ');
      const makeTitle=detail=>base.slice(0,150-titleSuffix.length-detail.length-3).trimEnd()+' · '+detail+titleSuffix;
      p.title=makeTitle(details);
      if(usedTitles.has(p.title))p.title=makeTitle(details+' · '+users.find(user=>user.key===item.owner).firstName);
      if(usedTitles.has(p.title))throw new Error(`Duplicate fictional advertisement title: ${item.key}`);
    }
    usedTitles.add(p.title);
  }
  for(const item of fixtures.filter(item=>item.input.type==='Telek')){Object.assign(item.input,item.kind==='property'?normalizePropertyLand(item.input):normalizeSearchLand(item.input));if(item.kind==='property')delete item.input.constructionAge;}
  return {users, fixtures, feedbackScenarios:[{key:'feedback-first-pass' + keySuffix,seller,buyer,property:propertyKey,search:searchKey,size:10}], activityScenarios, lifecycleScenarios};
}

const defaultCatalog = createDemoCatalog();
export const DEMO_USERS = defaultCatalog.users;
export const DEMO_FIXTURES = defaultCatalog.fixtures;

export const FEEDBACK_TEST_SCENARIO = Object.freeze(defaultCatalog.feedbackScenarios[0]);
export const DEMO_FEEDBACK_SCENARIOS = defaultCatalog.feedbackScenarios;

export const DEMO_ACTIVITY_SCENARIOS = defaultCatalog.activityScenarios;

export const DEMO_LIFECYCLE_SCENARIOS = defaultCatalog.lifecycleScenarios;
