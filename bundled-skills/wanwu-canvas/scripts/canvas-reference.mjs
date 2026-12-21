// Shared by the composer and the standalone skill. Never forward this query to
// runtime endpoints. It identifies an object inside the app, not a Wanwu scope.
const forbidden=/token|secret|pass(word|wd)?$|cookie|credential|authorization|auth$|signature|session|apiKey|privateKey|bearer|jwt|^key$|^sig$|^code$|^scope$|^canvasId$|^constructor$|^prototype$|^url$/i;
const maxLength=160;
const invalid=()=>Error('Invalid canvas reference. Use short, public object identifiers only.');

export function referenceQuery(params){
 if(params===null)return '';
 if(!params||typeof params!=='object'||Array.isArray(params))throw invalid();
 const entries=Object.entries(params);
 if(!entries.length||entries.length>4)throw invalid();
 const query=new URLSearchParams();
 for(const [key,value] of entries){
  if(!/^[a-z][a-z0-9_-]{0,39}$/i.test(key)||forbidden.test(key.replace(/[-_]/g,'')))throw invalid();
  if(typeof value!=='string'&&typeof value!=='boolean'&&!Number.isSafeInteger(value))throw invalid();
  const text=String(value);
  if(!/^[\p{L}\p{N}\p{M}_.:@+ /-]{1,128}$/u.test(text)||!text.trim()||text.includes('://')||/^eyJ[\w-]+\./.test(text)||/^bearer /i.test(text))throw invalid();
  query.append(key,text);
 }
 const encoded=query.toString();
 if(encoded.length>maxLength)throw invalid();
 return encoded;
}

export function parseCanvasReference(input){
 const [id,raw,...extra]=typeof input==='string'?input.split('?'):[];
 if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id||''))throw Error('Use --canvas with the complete canvas ID copied from Canvas tools');
 if(raw===undefined)return {canvasId:id.toLowerCase(),params:{}};
 if(extra.length||!raw||raw.length>maxLength||raw.includes('#')||raw.split('&').some(pair=>!pair.includes('=')))throw invalid();
 const query=new URLSearchParams(raw);
 const params=Object.fromEntries(query);
 if(Object.keys(params).length!==query.size)throw invalid();
 referenceQuery(params);
 return {canvasId:id.toLowerCase(),params};
}
