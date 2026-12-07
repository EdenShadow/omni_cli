// Register an explicit, local-user opt-in in the desktop Cordis profile.
// Keep a standalone copy so an app move, CLI update or uninstall cannot leave
// a dangling import in Harness's startup configuration.
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {lstatSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {isSeq,parseDocument} from 'yaml';
import {dshHome,dshHostPlugin} from './dsh-paths.mjs';

const id='wanwu-native-session-sharing';
const modules=['dsh-native-sharing.mjs','dsh-peer.mjs','dsh-host-plugin.mjs','dsh-run-completion.mjs','dsh-quota.mjs','runtime-quota.mjs','dsh-model-catalog.mjs'];
function readProfile(file){
  try{
    if(!lstatSync(file).isFile())throw Error('Harness 配置不是普通文件');
    return readFileSync(file,'utf8');
  }catch(error){if(error.code==='ENOENT')return null;throw error;}
}
function installModules(root){
  const files=modules.map(name=>[name,readFileSync(path.join(path.dirname(dshHostPlugin()),name))]);
  const hash=createHash('sha256');
  for(const [name,data] of files)hash.update(name).update(data);
  const dir=path.join(root,hash.digest('hex'));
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
  if(!['status','enable','disable'].includes(action))throw Error('Unknown Harness sharing action');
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
      owned.push({index,url,enabled:entry.get('disabled')!==true});
    }
  }
  if(action==='status')return {enabled:owned.some(e=>e.enabled)};
  if(!owned.length&&action==='disable')return {enabled:false};
  mkdirSync(profile,{recursive:true,mode:0o700});
  const url=action==='enable'?installModules(root):null;
  if(url&&owned.length===1&&owned[0].url===url&&owned[0].enabled)return {enabled:true};
  for(const item of owned.reverse())rows.items.splice(item.index,1);
  if(url)rows.items.push(doc.createNode({insert:[{id,name:url}]}));
  const tmp=path.join(profile,'.wanwu-'+randomUUID()+'.tmp');
  try{
    writeFileSync(tmp,doc.toString({lineWidth:0}),{flag:'wx',mode:0o600});
    if(readProfile(file)!==previous)throw Error('Harness 设置刚刚发生更改，请重试');
    renameSync(tmp,file);
  }finally{rmSync(tmp,{force:true});}
  return {enabled:!!url};
}
