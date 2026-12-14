// Register an explicit, local-user opt-in in the desktop Cordis profile.
// Keep a standalone copy so an app move, CLI update or uninstall cannot leave
// a dangling import in Harness's startup configuration.
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {lstatSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {isSeq,parseDocument} from 'yaml';
import {connectDshPeer} from './dsh-peer.mjs';
import {dshHome,dshHostPlugin} from './dsh-paths.mjs';

const id='wanwu-native-session-sharing';
const modules=['dsh-native-sharing.mjs','dsh-peer.mjs','dsh-host-plugin.mjs','dsh-run-completion.mjs','dsh-quota.mjs','runtime-quota.mjs','dsh-model-catalog.mjs'];
function readProfile(file){
  try{
    if(!lstatSync(file).isFile())throw Error('Harness 配置不是普通文件');
    return readFileSync(file,'utf8');
  }catch(error){if(error.code==='ENOENT')return null;throw error;}
}
// Only migrate known, unmodified opt-in installations. Never replace a custom
// or newer CLI plugin, or enable sharing as a side effect of opening a session.
const previousBuilds=[
  '879945858227f462f15f3abc38df394a56c73a99adcc09ef72d24bc544ba8442', // 1.2.570
  '5a78388949d22347f6e551dddea1a7dedd61e6b09595a28a4753bdab602e17f4', // 1.2.585
  'f1a5795c5ffc44595a1e6a63738a816e2bf02ffc77067d12473a9fd6f8e533a8', // 1.2.588
  '89792436cca144e70f9f396e58c1c0a4e5bef98a892fa3279e49df9624d59588', // 1.2.589
];
function verifiedBuild(root,url,builds){
  const build=builds.find(hash=>url===pathToFileURL(path.join(root,hash,modules[0])).href);
  if(!build||!lstatSync(root,{throwIfNoEntry:false})?.isDirectory()||
     !lstatSync(path.join(root,build),{throwIfNoEntry:false})?.isDirectory())return false;
  const hash=createHash('sha256');
  for(const name of modules){
    const file=path.join(root,build,name);
    if(!lstatSync(file,{throwIfNoEntry:false})?.isFile())return false;
    hash.update(name).update(readFileSync(file));
  }
  return hash.digest('hex')===build?build:false;
}

function bundledModules(){
  const files=modules.map(name=>[name,readFileSync(path.join(path.dirname(dshHostPlugin()),name))]);
  const hash=createHash('sha256');
  for(const [name,data] of files)hash.update(name).update(data);
  return {files,digest:hash.digest('hex')};
}
function installModules(root,{files,digest}){
  const dir=path.join(root,digest);
  if(lstatSync(root,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('Harness 共享插件目录异常');
  if(!lstatSync(dir,{throwIfNoEntry:false})){
    mkdirSync(root,{recursive:true,mode:0o700});
    const stage=mkdtempSync(path.join(root,'.install-'));
    try{
      for(const [name,data] of files)writeFileSync(path.join(stage,name),data,{mode:0o600});
      try{renameSync(stage,dir);}catch(error){
        // The desktop app and CLI can install the same content concurrently.
        if(!lstatSync(dir,{throwIfNoEntry:false}))throw error;
      }
    }finally{rmSync(stage,{recursive:true,force:true});}
  }
  if(!lstatSync(dir).isDirectory()||!files.every(([name,data])=>{
    const file=path.join(dir,name);
    return lstatSync(file,{throwIfNoEntry:false})?.isFile()&&readFileSync(file).equals(data);
  }))throw Error('Harness 共享插件文件校验失败');
  return pathToFileURL(path.join(dir,modules[0])).href;
}
export function dshSharingSettings(action='status',home=dshHome('dsh')){
  if(!['status','enable','disable','refresh','inspect','maintain'].includes(action))throw Error('Unknown Harness sharing action');
  const profile=path.join(home,'profiles','desktop'),file=path.join(profile,'cordis.patch.yml');
  const root=path.join(home,'wanwu-session-sharing');
  const previous=readProfile(file);
  const doc=parseDocument(previous||'[]');
  if(doc.errors.length||doc.contents&&!isSeq(doc.contents))throw Error('无法读取 Harness 桌面配置，请检查 cordis.patch.yml');
  const rows=doc.contents??doc.createNode([]);
  doc.contents=rows;
  const owned=[];
  for(const [index,row] of rows.items.entries()){
    const entries=row?.get?.('insert');
    if(!isSeq(entries))continue;
    for(const entry of entries.items){
      if(entry?.get?.('id')!==id)continue;
      const url=entry.get('name');
      if(typeof url!=='string'||!url.startsWith(pathToFileURL(root+path.sep).href)||entries.items.length!==1||row.items.length!==1)
        throw Error('Harness 中已有同名自定义插件，请检查配置');
      owned.push({index,url,entry,enabled:entry.get('disabled')!==true});
    }
  }
  const enabled=owned.some(e=>e.enabled);
  if(action==='status')return {enabled};
  const detailed=action==='inspect'||action==='maintain';
  const refresh=action==='refresh'||action==='maintain';
  let bundled;
  if(refresh||detailed){
    if(!enabled)return {enabled};
    // Only automatic upgrades and explicit diagnostics need to read module files.
    // Keep status cheap for the session reader and the model selection guard.
    if(owned.length!==1||owned[0].entry.items.length!==2)
      return detailed?{enabled,plugin:'unmanaged'}:{enabled};
    bundled=bundledModules();
    const installed=verifiedBuild(root,owned[0].url,[bundled.digest,...previousBuilds]);
    if(!installed||installed===bundled.digest||!refresh){
      const plugin=!installed?'unmanaged':installed===bundled.digest?'current':'outdated';
      return detailed?{enabled,plugin}:{enabled};
    }
  }
  if(!owned.length&&action==='disable')return {enabled:false};
  mkdirSync(profile,{recursive:true,mode:0o700});
  const url=action==='disable'?null:installModules(root,bundled??bundledModules());
  if(url&&owned.length===1&&owned[0].url===url&&owned[0].enabled)return {enabled:true};
  if(refresh)owned[0].entry.set('name',url);
  else{
    for(const item of owned.reverse())rows.items.splice(item.index,1);
    if(url)rows.items.push(doc.createNode({insert:[{id,name:url}]}));
  }
  const tmp=path.join(profile,'.wanwu-'+randomUUID()+'.tmp');
  try{
    writeFileSync(tmp,doc.toString({lineWidth:0}),{flag:'wx',mode:0o600});
    if(readProfile(file)!==previous)throw Error('Harness 设置刚刚发生更改，请重试');
    renameSync(tmp,file);
  }finally{rmSync(tmp,{force:true});}
  return detailed?{enabled:true,plugin:'current',updated:true}:{enabled:!!url};
}

// Observe an ephemeral ID, never open a real chat or claim its writer. A live
// connection confirms observation support, not the exact build loaded in RAM.
export async function dshSharingHealth(home=dshHome('dsh'),userHome){
  const state=dshSharingSettings('inspect',home);
  if(state.plugin!=='current')return state;
  let socket;
  try{
    socket=await connectDshPeer(home,randomUUID(),AbortSignal.timeout(3000),()=>{},()=>{},userHome,{observe:true});
    return {...state,connected:!!socket};
  }catch{return {...state,connected:false};}
  finally{socket?.destroy();}
}
