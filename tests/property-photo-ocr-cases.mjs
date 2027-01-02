/** Pure generated OCR inventory and CI partitioning; no browser, models or user photos. */
export const PHOTO_OCR_SHARD_COUNT=2;

export function broadOcrCases(){
 const cases=[];
const add=(id,dimension,options={})=>cases.push({id,dimension,text:['06 70 123 4567'],color:'#153bff',angle:0,style:'print',background:'scene',positive:true,...options});
const colors={blue:'#153bff',cyan:'#00cbe8',green:'#26c44c',red:'#f31838',magenta:'#de22bd',orange:'#f18b13',yellow:'#ffe800',white:'#ffffff',black:'#121212',gray:'#858585',purple:'#6f2bc2',brown:'#754326'};
for(const [name,color] of Object.entries(colors))for(const style of ['print','drawn'])add(`hue-${name}-${style}`,'hue',{color,style});
for(const angle of [-90,-45,-25,-10,0,10,25,45,90])for(const style of ['print','drawn'])add(`slope-${angle}-${style}`,'slope',{angle,style,color:'#e52d3a'});
for(const style of ['print','drawn'])for(const [name,text] of [['two-phone',['06 70','123 4567']],['three-phone',['+36','70 123','4567']]])add(`layout-${name}-${style}`,'multiline',{style,text,color:'#213de5'});
for(const angle of [0,25,-25,90])add(`email-${angle}`,'email',{text:['agent@example.test'],angle,color:'#2537ca'});
for(const text of [['agent@','example.test'],['agent','@example.test']])add(`email-multi-${cases.length}`,'multiline-email',{text,color:'#131313'});
for(const [name,color,background] of [['dark-light','#151515','light'],['light-dark','#efefef','dark'],['pale-white','#ffffff','light'],['gray-light','#858585','light'],['gray-dark','#858585','dark'],['blue-light','#253be5','light']])for(const style of ['print','drawn'])add(`contrast-${name}-${style}`,'contrast',{color,background,style});
for(const angle of [-90,-45,-25,25,45,90])for(const [layout,text,style] of [['two-phone',['06 70','123 4567'],'print'],['three-phone',['+36','70 123','4567'],'print'],['two-drawn',['06 70','123 4567'],'drawn'],['email',['agent@','example.test'],'print']])add(`rotated-multiline-${layout}-${angle}`,'rotated-multiline',{angle,text,style,color:'#233be5'});
for(const [name,text] of [['phone-unit',['06 70 m2','123 4567 Ft']],['date-price',['2026. 01. 03.','70 123 4567 Ft']],['international-area',['+36','70 123','4567 m2']],['counts',['35 m2','25 m2','06 db','70 cm']]])add(`negative-multiline-${name}`,'negative-multiline',{text,color:'#233be5',positive:false});
for(const angle of [-90,-45,-25,25,45,90])add(`negative-rotated-multiline-unit-${angle}`,'negative-rotated-multiline',{angle,text:['+36','70 123','4567 m2'],color:'#233be5',positive:false});
for(const [name,text] of [['price',['70 123 4567 Ft']],['area',['70 123 4567 m2']],['date',['2026. 01. 03.']],['label',['HOME SWEET HOME']],['dimensions',['35 m2 + 25 m2']],['year',['2025 / 1986 / 2000']]])for(const color of ['#173bff','#f31838','#ffffff'])add(`negative-${name}-${color.slice(1)}`,'negative',{text,color,positive:false});

 return cases;
}

/** Local execution is complete by default; CI names each disjoint half explicitly. */
export function photoOcrSuitePlan(args=[]){
 if(!Array.isArray(args)||args.length>1||args.length===1&&(typeof args[0]!=='string'||!/^--ocr-shard=[12]$/.test(args[0])))throw new Error('Use the complete photo suite or --ocr-shard=1 / --ocr-shard=2.');
 const shard=args.length?Number(args[0].slice(-1)):null,all=broadOcrCases();
 return Object.freeze({shard,shardCount:PHOTO_OCR_SHARD_COUNT,runContracts:shard!==2,totalCases:all.length,
  cases:Object.freeze(all.filter((_,index)=>shard===null||index%PHOTO_OCR_SHARD_COUNT===shard-1)),
  label:shard===null?'complete photo suite':`photo OCR shard ${shard}/${PHOTO_OCR_SHARD_COUNT}`});
}
