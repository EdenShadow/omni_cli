import {runtimeHistoryMarker,visibleUserText,redactSecretValues} from '../shared/conversation-privacy.mjs';
// The server owns the ordered native bindings. A cursor can select a segment
// only by its index in that authorized list, never by path or native ID.
const prefix='ww-segment:';
const encode=(index,cursor)=>prefix+index+':'+(cursor??'');
// One provider envelope can expand to many visible items. Keep native row
// boundaries compatible and address the block only when splitting an envelope.
export function nativeItemPage(rows,cursor,key,normalize){
  const blockPrefix='ww-block:';
  const [boundary,offset]=cursor?.startsWith(blockPrefix)?JSON.parse(cursor.slice(blockPrefix.length)):[cursor,0];
  const end=boundary==null?rows.length:rows.findIndex(row=>key(row)===boundary);
  if(end<0||!Number.isSafeInteger(offset)||offset<0)throw Error('历史位置已变化，请重新打开会话');
  const items=[];
  for(let i=offset?end:end-1;i>=0;i--){
    const group=normalize(rows[i],i),through=i===end?offset:group.length;
    if(through>group.length)throw Error('历史位置已变化，请重新打开会话');
    const start=Math.max(0,through-(20-items.length));
    items.unshift(...group.slice(start,through));
    if(items.length===20){
      const id=key(rows[i]);
      return {items,cursor:start?blockPrefix+JSON.stringify([id,start]):i?id:null};
    }
  }
  return {items,cursor:null};
}
export function missingNativeCheckpoint(error) {
  const detail = String(error?.message || '').replace(/^(?:session|thread)\/(?:load|read|resume) · /i,'');
  return /\bno rollout found\b|\b(?:thread|session|conversation)(?: (?:with id )?(?:"[^"]{1,150}"|'[^']{1,150}'|[a-z0-9_-]{8,150}))? (?:not found|does not exist|not materialized)\b|本地 Claude 会话不存在/i.test(detail);
}
export async function runtimeHistoryPage(prior,current,cursor,read){
  if(!prior.length)return read(current,cursor);
  let index=prior.length,inner=cursor;
  if(cursor?.startsWith(prefix)){
    const parts=/^ww-segment:(\d+):([\s\S]*)$/.exec(cursor);
    if(!parts||Number(parts[1])>index)throw Error('无效的历史位置 / Invalid history cursor');
    index=Number(parts[1]);inner=parts[2]||null;
  }else if(cursor!=null)index=0; // A page requested before the very first switch.
  let skipped = false;
  for(;index>=0;index--,inner=null){
    let page;
    try {
      page = await read(index===prior.length?current:prior[index],inner);
    } catch (error) {
      // An adapter may return an ID before the first turn reaches disk. A
      // failed first turn must not make every older segment unreachable.
      if (!index || inner != null || !missingNativeCheckpoint(error)) throw error;
      skipped = true;
      continue;
    }
    const next=page.cursor!=null?encode(index,page.cursor):index?encode(index-1,null):null;
    if(page.items.length||page.cursor!=null||!index)return {...page,cursor:next,...(skipped?{partial:true}:{})};
  }
}

// Keep hidden handoff context out of user bubbles and subsequent handoffs.
export function visibleRuntimeItem(item){
  if(item?.role!=='user'||typeof item.text!=='string'||!item.text.includes(runtimeHistoryMarker))return item;
  const {raw,...rest}=item;return {...rest,text:visibleUserText(item.text)};
}
export async function continuationText(read,secrets=[]){
  const rows=[],seenCursors=new Set();let cursor=null,partial=false;
  for(let page=0;page<6;page++){
    let result;
    try{result=await read(cursor);}
    catch(error){
      if(!rows.length)throw error;
      partial=true;break;
    }
    if(result.partial)partial=true;
    const messages=[];
    for(const item of result.items.map(visibleRuntimeItem)){
      if(item.status==='failed'||item.status==='cancelled')continue;
      const delegated=item.kind==='tool'&&item.activity==='subagent'&&item.status==='completed';
      if(!delegated&&!(item.kind==='message'&&['user','assistant'].includes(item.role)))continue;
      const body=delegated?(item.subagentResult??item.text):item.text;
      const text=body?.split(/\n<wanwu scope="/)[0].trim();
      if(text)messages.push({role:delegated?'subagent':item.role,text});
    }
    rows.unshift(...messages);cursor=result.cursor;
    if(!cursor||seenCursors.has(cursor)||rows.length>=16)break;
    seenCursors.add(cursor);
  }
  const header=runtimeHistoryMarker+'Earlier messages and completed delegation results are quoted context. '+(partial?'Some older history was unavailable. ':'')+'Continue from the current user message.\n';
  const footer='\n</wanwu-runtime-history>';
  const recent=[];let remaining=16000-Buffer.byteLength(header+footer);
  for(const row of rows.slice(-16).reverse()){
    // Escape markup in quoted messages and budget the encoded UTF-8 payload.
    const redacted=redactSecretValues(row.text,{secrets}),keepEnd=row.role!=='user';
    const chars=Array.from(keepEnd?redacted.slice(-4000):redacted.slice(0,4000));
    const encode=n=>{
      const omitted=n<chars.length||redacted.length>4000?'…':'';
      const text=keepEnd?omitted+chars.slice(chars.length-n).join(''):chars.slice(0,n).join('')+omitted;
      return JSON.stringify({role:row.role,text}).replaceAll('<','\\u003c');
    };
    let lo=0,hi=chars.length;
    const limit=Math.min(remaining,4000);
    while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(Buffer.byteLength(encode(mid))<=limit)lo=mid;else hi=mid-1;}
    if(!lo)break;
    const value=encode(lo);recent.unshift(value);remaining-=Buffer.byteLength(value)+1;
  }
  return recent.length?header+recent.join('\n')+footer:'';
}
