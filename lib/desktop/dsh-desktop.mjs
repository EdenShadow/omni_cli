import path from 'node:path';
import {accessSync,closeSync,constants,existsSync,openSync,readFileSync,readSync,statSync} from 'node:fs';
import {homedir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {parseDocument} from 'yaml';

const defaultCli='dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js';
const inspected=new Map();

// Electron exposes files inside an ASAR directly. Plain Node (Omni CLI) does
// not. Read its bounded Pickle header only, never the whole desktop package.
function hasEntry(archive,stat,entry){
  const direct=path.join(archive,entry);
  if(existsSync(direct)){
    const member=statSync(direct);
    return member.isFile()&&member.size>0;
  }
  if(!stat.isFile())return false;
  const fd=openSync(archive,'r');
  try{
    const prefix=Buffer.alloc(16);
    if(readSync(fd,prefix)!==16||prefix.readUInt32LE(0)!==4)return false;
    const header=prefix.readUInt32LE(4),length=prefix.readUInt32LE(12);
    if(header<length+8||header>32*1024*1024||header+8>stat.size)return false;
    const bytes=Buffer.alloc(length);
    if(readSync(fd,bytes)!==length)return false;
    let record=JSON.parse(bytes.toString('utf8'));
    for(const part of entry.split('/'))record=record?.files?.[part];
    if(!Number.isSafeInteger(record?.size)||record.size<=0)return false;
    if(record.unpacked){
      const member=statSync(path.join(archive+'.unpacked',entry));
      return member.isFile()&&member.size===record.size;
    }
    const offset=Number(record.offset);
    return Number.isSafeInteger(offset)&&offset>=0&&header+8+offset+record.size<=stat.size;
  }finally{closeSync(fd);}
}

function desktopEntry(executable,archive,launcher,platform){
  try{
    if(!statSync(executable).isFile())return null;
    if(platform==='darwin')accessSync(executable,constants.X_OK);
    const script=statSync(launcher),pkg=statSync(archive);
    if(!script.isFile()||script.size>65536)return null;
    const key=[script,pkg].map(s=>[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':')).join('/');
    const cached=inspected.get(archive);
    if(cached?.key===key&&!pkg.isDirectory())return cached.entry;
    // Follow the CLI's relative JS entry across layout changes. Only paths
    // within this archive are valid. Never interpret the launcher as code.
    const match=readFileSync(launcher,'utf8').replaceAll('\\','/').match(/app\.asar\/([^"'\s]+)/i);
    const entry=match?.[1]??defaultCli;
    if(!/^(?:[\w@.-]+\/)*[\w.-]+\.[cm]?js$/i.test(entry)||entry.split('/').some(part=>part==='.'||part==='..'))return null;
    if(!hasEntry(archive,pkg,entry))return null;
    if(inspected.size>=8)inspected.clear();
    inspected.set(archive,{key,entry});
    return entry;
  }catch{return null;}
}

// Use the desktop application's own CLI bootstrap so its ASAR/native-module
// hooks stay intact. Never evaluate a .cmd file or pass prompts through a shell.
export function desktopDshLaunch(executable,{platform=process.platform,exists=existsSync}={}){
  if(!executable||!['win32','darwin'].includes(platform))return null;
  const paths=platform==='darwin'?path.posix:path;
  if(paths.basename(executable).toLowerCase()!==(platform==='win32'?'deepseek harness.exe':'deepseek harness'))return null;
  const root=paths.dirname(executable),resources=platform==='darwin'?paths.join(root,'../Resources'):paths.join(root,'resources');
  const archive=paths.join(resources,'app.asar'),launcher=paths.join(resources,'runtime/cli/bin',platform==='win32'?'dsh.cmd':'dsh');
  if(![executable,archive,launcher].every(exists))return null;
  const entry=exists===existsSync?desktopEntry(executable,archive,launcher,platform):defaultCli;
  return entry?{command:executable,args:['--expose-internals',paths.join(archive,entry)]}:null;
}
let registryCache;
function readWindowsDshRegistry(){
  if(process.platform!=='win32')return [];
  if(registryCache&&Date.now()-registryCache.time<30_000)return registryCache.rows;
  let rows=[];
  try{
    const command="$ErrorActionPreference='SilentlyContinue'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new(); @(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object { $_.DisplayName -match '^DeepSeek Harness(?:$|\\s+\\d)' } | Select-Object DisplayName,InstallLocation,DisplayIcon) | ConvertTo-Json -Compress";
    const shell=path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
    rows=JSON.parse(execFileSync(shell,['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true,timeout:5000,maxBuffer:1024*1024}));
  }catch{}
  registryCache={time:Date.now(),rows};
  return rows;
}
export function registeredDshCandidates(rows){
  return (Array.isArray(rows)?rows:rows?[rows]:[]).flatMap(row=>{
    if(!/^DeepSeek Harness(?:$|\s+\d)/i.test(row?.DisplayName||''))return [];
    const location=typeof row.InstallLocation==='string'?row.InstallLocation.trim().replace(/^"(.*)"$/,'$1'):'';
    const icon=typeof row.DisplayIcon==='string'?row.DisplayIcon.trim().replace(/,\s*-?\d+$/,'').replace(/^"(.*)"$/,'$1'):'';
    return [location&&path.join(location,'DeepSeek Harness.exe'),icon].filter(Boolean);
  });
}
export function desktopDshFromLauncher(file,{platform=process.platform,exists=existsSync}={}){
  if(platform!=='win32'||!/[\\/]resources[\\/]runtime[\\/]cli[\\/]bin[\\/]dsh\.cmd$/i.test(file||''))return null;
  const executable=path.resolve(path.dirname(file),'../../../..','DeepSeek Harness.exe');
  return desktopDshLaunch(executable,{platform,exists})?executable:null;
}
export function findDesktopDsh({env=process.env,platform=process.platform,exists=existsSync,readRegistry=readWindowsDshRegistry}={}){
  const candidates=platform==='darwin'?['/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness',path.posix.join(env.HOME||homedir(),'Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness')]:platform==='win32'?[
    env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'Programs/DeepSeek Harness/DeepSeek Harness.exe'),
    ...[env.ProgramFiles,env.ProgramW6432,env['ProgramFiles(x86)']].filter(Boolean).map(root=>path.join(root,'DeepSeek Harness/DeepSeek Harness.exe')),
  ]:[];
  const installed=candidates.find(file=>desktopDshLaunch(file,{platform,exists}));
  if(installed)return installed;
  if(platform==='win32'){
    try{return registeredDshCandidates(readRegistry()).find(file=>desktopDshLaunch(file,{platform,exists}))||null;}catch{}
  }
  return null;
}

// The active web profile is loaded by DSH itself. Import only model providers
// from its sibling profiles, never their UI/plugins or executable YAML tags.
export function dshModelProfiles(home){
  return ['desktop','tui'].map(source=>{
    let providers={},disabled=false;
    const visit=rows=>{if(!Array.isArray(rows))return;for(const row of rows){
      if(row?.id==='llm-pi-ai'){
        if(Object.hasOwn(row,'disabled'))disabled=row.disabled!==false;
        if(Object.hasOwn(row,'config'))providers=row.config?.providers||{};
      }
      if(row?.group)visit(row.config);
      if(row?.insert)visit(row.insert);
    }};
    for(const name of ['cordis.yml','cordis.patch.yml']){
      const file=path.join(home,'profiles',source,name);
      try{
        const document=parseDocument(readFileSync(file,'utf8'),{customTags:[{tag:'tag:yaml.org,2002:js',resolve:()=>null}]});
        if(document.errors.length)throw Error('Invalid profile');
        visit(document.toJS({maxAliasCount:100}));
      }catch(error){if(error.code!=='ENOENT')throw Error(`无法读取 DeepSeek ${source} 的模型配置，请检查配置文件`);}
    }
    return {source,providers:disabled?{}:providers};
  });
}
