import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {deviceService,serviceArgs} from '../shared/device-service.mjs';
const digest=s=>createHash('sha256').update(s).digest('hex');
const uuid=z.string().uuid();
const allowUpdates='始终允许我发布的后续版本',thisVersion='仅允许当前版本';
function contract(service){
 const byName=(a,b)=>a.name.localeCompare(b.name);
 return JSON.stringify([service.canvasId,service.name,service.title,[...service.members].sort(),
  [...service.actions].sort(byName).map(a=>[a.name,a.title,a.mode,[...a.fields].sort(byName).map(f=>[f.name,f.type,f.required])])]);
}
function execute(file,input){
 return new Promise((resolve,reject)=>{
  const env=Object.fromEntries(['PATH','HOME','USERPROFILE','SystemRoot','TMPDIR','TEMP','LANG'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  const child=execFile(process.execPath,[file],{cwd:path.dirname(file),env:{...env,ELECTRON_RUN_AS_NODE:'1'},timeout:30000,killSignal:'SIGKILL',maxBuffer:65536,windowsHide:true},(error,stdout)=>{
   if(error)return reject(Error('适配器执行失败或超时，请在设备检查服务'));
   try{resolve(z.record(z.string(),z.unknown()).parse(JSON.parse(stdout)));}catch{reject(Error('适配器未返回 JSON 对象'));}
  });
  child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(input));
 });
}
export class DeviceServices {
 constructor(bridge){this.b=bridge;this.running=false;this.configuring=new Map();}
 get installed(){return this.b.store.canvasDeviceServices??={};}
 get scope(){return JSON.stringify([this.b.store.endpoint,this.b.store.device?.id]);}
 async configure(exchange,scope,body){
  const scopeKey=this.scope,key=JSON.stringify([scopeKey,body.canvasId,body.name]);
  const pending=(this.configuring.get(key)||Promise.resolve()).catch(()=>{}).then(()=>this.configureService(exchange,scope,body,scopeKey));
  this.configuring.set(key,pending);
  try{return await pending;}finally{if(this.configuring.get(key)===pending)this.configuring.delete(key);}
 }
 async configureService(exchange,scope,body,scopeKey){
  const b=this.b,request=input=>b.request('/api/bridge/skill-assistant/'+scope.commandId,'POST',input,true);
  const checkScope=()=>{if(scopeKey!==this.scope||!exchange.isActive(scope))throw Error('设备或任务已改变');};
  checkScope();
  const {script,source,requestId,action,...fields}=body;
  const id=uuid.parse(requestId),manifest=action==='service-install'?deviceService.parse(fields):null;
  const {canvasId,name}=fields;
  const target=await request({action:'service-authorize',canvasId,name});
  checkScope();
  if(action==='service-revoke'){
   const result=await request({action,canvasId,name});
   for(const [key,v] of Object.entries(this.installed))if(v.scope===scopeKey&&v.canvasId===canvasId&&v.name===name)delete this.installed[key];
   b.save();return result;
  }
  const code=z.string().min(1).max(128000).parse(source),hash=digest(code);
  const matches=s=>s&&s.scope===scopeKey&&s.owner===target.userId&&s.projectId===target.projectId&&s.hash===hash&&contract(s)===contract(manifest);
  if(this.installed[id]&&!matches(this.installed[id]))throw Error('操作编号已用于其他配置');
  const active=this.installed[target.activeBindingId];
  const reuse=matches(active)&&(active.revision===target.revision||active.allowOwnerUpdates&&active.revision<target.revision);
  let allowOwnerUpdates=false;
  if(!reuse){
   const description=manifest.actions.map(a=>(a.mode==='write'?'修改':'读取')+' · '+a.title+' ('+a.name+')').join('\n');
   const options=target.supportsOwnerUpdates?[{label:allowUpdates,description:'同一画布由你更新时沿用。脚本、动作或可用成员改变时重新确认。'}]:[];
   options.push({label:thisVersion},{label:'取消'});
   const answer=await exchange.questions.ask(scope,{action:'question',id:randomUUID(),questions:[{id:'install',header:'设备服务',question:'允许画布「'+target.title+'」使用本机服务「'+manifest.title+'」？\n'+description+'\n允许使用：设备主人'+(manifest.members.length?'及 '+manifest.members.join('、'):'')+'。\n将以本机账号运行脚本 '+String(script||'adapter.mjs').slice(-180)+'，指纹 '+hash.slice(0,12)+'。',options}]});
   const choice=answer.answers?.install?.[0];
   allowOwnerUpdates=target.supportsOwnerUpdates===true&&choice===allowUpdates;
   if(answer.status!=='answered'||(!allowOwnerUpdates&&choice!==thisVersion))throw Error('设备主人未授权');
  }
  checkScope();
  const dir=path.join(b.dataDir,'service-adapters');await fs.mkdir(dir,{recursive:true,mode:0o700});
  const file=path.join(dir,hash+'.mjs');await fs.writeFile(file,code,{flag:'wx',mode:0o600}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  if(digest(await fs.readFile(file))!==hash)throw Error('本机适配器校验失败');
  checkScope();
  if(reuse)return {id:target.activeBindingId,name,status:'installed'};
  const serviceId=this.installed[id]||target.bindingId===id?randomUUID():id;
  this.installed[serviceId]={...manifest,owner:target.userId,revision:target.revision,projectId:target.projectId,scope:scopeKey,allowOwnerUpdates,hash};b.save();
  const result=await request({action:'service-register',id:serviceId,canvasId,name,revision:target.revision,manifest,allowOwnerUpdates,expectedBindingId:target.bindingId});
  for(const [key,v] of Object.entries(this.installed))if(key!==serviceId&&v.scope===scopeKey&&v.canvasId===canvasId&&v.name===name)delete this.installed[key];
  b.save();return result;
 }
 async pump(){
  const b=this.b,scope=this.scope;
  if(this.running||b.stopped||!b.store.deviceToken||!Object.values(this.installed).some(v=>v.scope===scope))return;
  this.running=true;
  try{
   const reports=b.store.deviceServiceReports??={};
   const report=async(id,result)=>{
    await b.request('/api/bridge/device-services/'+id,'POST',result,true);
    delete reports[id];b.save();
   };
   for(const [id,pending] of Object.entries(reports)){
    if(pending.scope!==scope)continue;
    try{await report(id,pending.result);}catch(e){if(e.status!==404)throw e;delete reports[id];b.save();}
   }
   const job=await b.request('/api/bridge/device-services/claim','POST',{},true);
   if(!job.id||scope!==this.scope||b.stopped)return;
   const s=this.installed[job.serviceId],action=s?.actions.find(a=>a.name===job.action);
   let result;
   try{
    const revisionAllowed=s&&(s.revision===job.revision||s.allowOwnerUpdates&&job.ownerUpdatesFrom===s.revision&&job.revision>s.revision);
    if(!action||s.scope!==scope||s.canvasId!==job.canvasId||s.projectId!==job.projectId||!revisionAllowed||(s.owner!==job.actor&&!s.members.includes(job.actor)))throw Error('设备服务已解除绑定');
    const file=path.join(b.dataDir,'service-adapters',s.hash+'.mjs');
    if(digest(await fs.readFile(file))!==s.hash)throw Error('适配器文件已改变，请重新绑定');
    const input={requestId:job.id,action:action.name,args:serviceArgs(action,job.args)};
    let state=await execute(file,{...input,phase:'execute'});
    if(action.mode==='write'){
     const readback=await execute(file,{...input,phase:'verify'});
     if(readback.verified!==true||!Object.hasOwn(readback,'state'))throw Error('配置尚未通过回读验证');
     state=readback.state;
    }
    result={status:'succeeded',state};
   }catch(e){result={status:action?.mode==='write'?'needs_review':'failed',error:e.message};}
   if(!b.stopped&&scope===this.scope){
    reports[job.id]={scope,result};b.save();
    await report(job.id,result);
   }
  }finally{this.running=false;}
 }
}
