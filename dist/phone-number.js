/** Hungarian mobile syntax only; this does not verify ownership or reachability.
 * NMHH national numbering plan, updated 2026-04-08:
 * https://english.nmhh.hu/article/185491/Hungarian_National_Numbering_Plan
 * The API uses the same rules and backend/fixtures/hungarian-phone-cases.json.
 */
export const HUNGARIAN_PHONE_ERROR_MESSAGE='Adj meg érvényes magyar mobiltelefonszámot.';
export const HUNGARIAN_PHONE_REQUIRED_MESSAGE='A telefonszám megadása kötelező.';

export function normalizeHungarianPhone(value) {
  if(typeof value!=='string')throw new Error(HUNGARIAN_PHONE_REQUIRED_MESSAGE);
  const text=value.replace(/^[ \t\r\n\u00a0\u202f]+|[ \t\r\n\u00a0\u202f]+$/g,'');
  if(!text)throw new Error(HUNGARIAN_PHONE_REQUIRED_MESSAGE);
  const invalid=()=>{throw new Error(HUNGARIAN_PHONE_ERROR_MESSAGE);};
  if(text.length>40||text.startsWith('-')||text.endsWith('-'))invalid();
  let compact='',parentheses=false,digitsInParentheses=false,previousDash=false;
  for(const character of text){
    if(character===' '||character==='\u00a0'||character==='\u202f')continue;
    if(character==='('){if(parentheses)invalid();parentheses=true;digitsInParentheses=false;continue;}
    if(character===')'){if(!parentheses||!digitsInParentheses)invalid();parentheses=false;continue;}
    if(character==='-'){if(previousDash)invalid();previousDash=true;continue;}
    if(character>='0'&&character<='9'){compact+=character;if(parentheses)digitsInParentheses=true;previousDash=false;continue;}
    if(character==='+'){compact+=character;previousDash=false;continue;}
    invalid();
  }
  if(parentheses||previousDash)invalid();
  let national=compact;
  if(national.startsWith('+36'))national=national.slice(3);
  else if(national.startsWith('0036'))national=national.slice(4);
  else if(national.startsWith('06'))national=national.slice(2);
  if(!/^(?:20|30|31|50|70)[0-9]{7}$/.test(national))invalid();
  return '+36'+national;
}
