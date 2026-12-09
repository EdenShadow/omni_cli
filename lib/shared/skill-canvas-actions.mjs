import {z} from 'zod';

const id=z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
const fieldName=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/).refine(s=>!['constructor','prototype'].includes(s));
const input=z.object({
  name:fieldName,type:z.enum(['string','boolean','number']),required:z.boolean().default(false)
}).strict();
const binding=z.object({
  field:id,as:fieldName,in:z.enum(['header','body']),prefix:z.enum(['Bearer ','Token ','']).default('')
}).strict();
const endpoint=z.string().max(2048).url().refine(value=>{
  const u=new URL(value);
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&!u.search&&
    /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)&&!u.hostname.endsWith('.local');
});
const action=z.object({
  name:z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/),
  title:z.string().trim().min(1).max(100),
  url:endpoint,method:z.enum(['GET','POST']),
  fields:z.array(input).max(24).default([]),
  dependency:id.optional(),inject:z.array(binding).max(20).default([]),
  result:z.array(fieldName).min(1).max(32)
}).strict();
const manifest=z.object({schemaVersion:z.literal(1),skill:id,actions:z.array(action).min(1).max(24)}).strict();
const unique=values=>new Set(values).size===values.length;

// This optional file is independent of the credential format understood by
// older clients. The registry validates and stores it with the active release.
export function skillCanvasActions(pkg,credentials){
  const file=pkg.files.find(f=>f.path.toLowerCase()==='wanwu.canvas.json');
  if(!file)return [];
  const fail=()=>{throw Error('请检查 wanwu.canvas.json 的技能名、HTTPS 地址、动作、凭据字段和返回字段');};
  if(file.path!=='wanwu.canvas.json'||!file.data||file.data.length>65536)fail();
  let doc;
  try{doc=manifest.parse(JSON.parse(Buffer.from(file.data,'base64').toString('utf8')));}catch{fail();}
  if(doc.skill!==pkg.name||!unique(doc.actions.map(a=>a.name)))fail();
  for(const a of doc.actions){
    const dependency=credentials.find(d=>d.id===a.dependency);
    if(a.name==='status.read'||!unique(a.fields.map(f=>f.name))||!unique(a.result))fail();
    if(a.dependency?(!dependency||!a.inject.length):a.inject.length)fail();
    const inputs=new Set(a.fields.map(f=>f.name));
    const headers=new Set();
    for(const b of a.inject){
      if(!dependency.fields.some(f=>f.id===b.field))fail();
      if(b.in==='header'){
        const name=b.as.toLowerCase();
        if(!/^(authorization|api-key|x-[a-z0-9-]+)$/.test(name)||/^x-(forwarded|original|real-ip|http-method|rewrite)/.test(name)||headers.has(name))fail();
        headers.add(name);
      }else{
        if(a.method!=='POST'||b.prefix||inputs.has(b.as))fail();
        inputs.add(b.as);
      }
    }
  }
  return doc.actions;
}
