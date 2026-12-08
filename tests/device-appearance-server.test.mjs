import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {client} from '../src/client.mjs';
import {RuntimeBridge} from '../lib/desktop/bridge.mjs';
import {SkillExchange} from '../lib/desktop/skills/exchange.mjs';
const sync=fileURLToPath(new URL('../bundled-skills/wanwu-skills-sync/scripts/sync.mjs',import.meta.url));
test('headless CLI ordinary session redesigns a separate device and shares it with desktop/web', {skip:!process.env.OMNI_WANWU_SOURCE,timeout:60000}, async()=>{
 const {fixture,enqueue,until}=await import(pathToFileURL(path.join(process.env.OMNI_WANWU_SOURCE,'tests/helpers/scene-assistant-fixture.mjs')));
 const f=await fixture({Bridge:RuntimeBridge,Exchange:SkillExchange});
 try{
  const d=f.devices[0],target=f.devices[1].bound.device.id,command=await enqueue(f,d,'重新设计另一台电脑的外观');await until(()=>d.runs.length);
  const file=path.join(d.dataDir,'skill-contexts',command+'.json'),cli=async(...args)=>JSON.parse((await promisify(execFile)(process.execPath,[sync,'--context',file,...args])).stdout);
  assert.equal((await cli('context')).capabilities.sceneDevices,true);
  const before=await f.call(`/projects/${f.project.id}/snapshot`,f.owner.token);
  const id=randomUUID(),workspace=path.join(f.dir,id),args=['--request',id,'--workspace',workspace];
  const prepared=await cli('scene-prepare',...args,'--kind','device','--device',target,'--text','保留完整静态外观，修改为浮空电脑');
  assert.equal(prepared.targetDevice.id,target);
  assert.equal(JSON.parse(readFileSync(path.join(workspace,'SCENE_CONTEXT.json'),'utf8')).targetDevice.id,target);
  await cli('scene-preview',...args);const result=await cli('scene-apply',...args);assert.equal(result.status,'applied');assert.equal(result.deviceId,target);
  assert.equal((await cli('scene-apply',...args)).assetId,result.assetId);
  const desktop=await f.call(`/projects/${f.project.id}/snapshot`,f.owner.token),web=await f.call(`/projects/${f.project.id}/snapshot`,f.other.token);
  for(const s of [desktop,web])assert.equal(s.devices.find(d=>d.id===target).appearance.assetId,result.assetId);
  assert.deepEqual(desktop.sessions,before.sessions);assert.deepEqual(desktop.project,before.project);
  assert.equal((await cli('scene-context')).devices.find(d=>d.id===target).appearanceAssetId,result.assetId);
 }finally{await f.close();}
});

test('manual Antigravity turns resolve their own scope to preview and apply an existing device design', {skip:!process.env.OMNI_WANWU_SOURCE,timeout:60000}, async()=>{
 const {fixture,enqueue,until}=await import(pathToFileURL(path.join(process.env.OMNI_WANWU_SOURCE,'tests/helpers/scene-assistant-fixture.mjs')));
 const f=await fixture({Bridge:RuntimeBridge,Exchange:SkillExchange,provider:'antigravity'});
 try{
  const d=f.devices[0],target=f.devices[1].bound.device.id;
  const env={...process.env,WANWU_CONTEXT_FILE:'',WANWU_RUNTIME_DIR:path.join(d.dataDir,'runtime')};
  const call=async(scope,...args)=>JSON.parse((await promisify(execFile)(process.execPath,[sync,'--scope',scope,...args],{env})).stdout);
  async function send(text){
   const count=d.runs.length;
   const id=await enqueue(f,d,text);
   await until(()=>d.runs.length>count);
   const scope=d.runs[count].prompt.match(/^<wanwu scope="([^"]+)"/m)?.[1];
   assert.equal(scope,id);
   return scope;
  }
  const first=await send('预览另一台电脑的外观');
  const request=randomUUID(),args=['--request',request,'--workspace',path.join(f.dir,request)];
  await call(first,'scene-prepare',...args,'--kind','device','--device',target,'--text','Floating workstation');
  const manifestFile=path.join(f.dir,request,'output','device.json');
  const manifest=JSON.parse(readFileSync(manifestFile,'utf8'));
  writeFileSync(manifestFile,JSON.stringify({...manifest,name:'Gemini workstation'}));
  await call(first,'scene-preview',...args);
  d.finish();
  await until(()=>!d.b.busy.has(first));

  const second=await send('把刚才的设计应用上去');
  await assert.rejects(call(first,'scene-apply',...args),/expired/);
  const applied=await call(second,'scene-apply',...args);
  assert.equal(applied.status,'applied');assert.equal(applied.deviceId,target);
  const peer=await f.call('/projects/'+f.project.id+'/snapshot',f.other.token);
  const appearance=peer.devices.find(v=>v.id===target).appearance;
  assert.equal(appearance.assetId,applied.assetId);assert.equal(appearance.name,'Gemini workstation');
  assert.equal(peer.devices.find(v=>v.id===d.bound.device.id).appearance,null);

  // Keep ownership of the executing device while removing both ways to edit the target.
  f.app.db.prepare('UPDATE devices SET user_id=? WHERE id=?').run(f.other.user.id,target);
  f.app.db.prepare('UPDATE projects SET owner_id=? WHERE id=?').run(f.other.user.id,f.project.id);
  await f.call('/projects/'+f.project.id+'/members/'+f.owner.user.id+'/device-access',f.other.token,'PUT',{mode:'all',computerIds:[],revision:0});
  const fresh=randomUUID();
  await assert.rejects(call(second,'scene-prepare','--request',fresh,'--workspace',path.join(f.dir,fresh),'--kind','device','--device',target,'--text','Change appearance'),/Only a project manager or device owner/);
 }finally{await f.close();}
});

test('standard CLI startup shares manual Antigravity with the initiating project member', {skip:!process.env.OMNI_WANWU_SOURCE,timeout:60000}, async()=>{
 const {fixture,enqueue,until}=await import(pathToFileURL(path.join(process.env.OMNI_WANWU_SOURCE,'tests/helpers/scene-assistant-fixture.mjs')));
 const createBridge=({store,dataDir,notify,save})=>{
  const saved=process.env.WANWU_RUNTIME_DIR;
  process.env.WANWU_RUNTIME_DIR=path.join(dataDir,'runtime');
  try{return client({store,directory:dataDir,save},notify);}
  finally{if(saved===undefined)delete process.env.WANWU_RUNTIME_DIR;else process.env.WANWU_RUNTIME_DIR=saved;}
 };
 const f=await fixture({createBridge,Exchange:SkillExchange,provider:'antigravity'});
 try{
  const device=f.devices[0];
  const snapshot=await f.call('/projects/'+f.project.id+'/snapshot',f.other.token);
  assert.equal(snapshot.devices.find(d=>d.id===device.bound.device.id).memberAntigravity,true);
  const command=await enqueue(f,device,'检查项目设备',f.other.token);
  await until(()=>device.runs.length===1);
  assert.ok(device.runs[0].prompt.includes('<wanwu scope="'+command+'"'));
  const args=['--scope',command,'scene-prepare','--request',randomUUID(),'--workspace',path.join(f.dir,'art'),'--kind','device','--device',device.bound.device.id,'--text','Change workstation'];
  await assert.rejects(promisify(execFile)(process.execPath,[sync,...args],{env:{...process.env,WANWU_RUNTIME_DIR:device.b.runtimeDirectory,WANWU_CONTEXT_FILE:''}}),/Only a project manager or device owner/);
 }finally{await f.close();}
});
