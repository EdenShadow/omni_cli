import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {findDesktopDsh,desktopDshLaunch,registeredDshCandidates} from '../lib/desktop/dsh-desktop.mjs';
import {runtimeLaunch,resolveRuntimeExecutable} from '../lib/desktop/runtime-launch.mjs';
import {detectExternalDsh} from '../lib/desktop/runtimes.mjs';

// A one-byte packed file in a genuine ASAR header. No runtime is started.
function asarFixture(entry='dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'){
  const tree=entry.split('/').reduceRight((node,key)=>({files:{[key]:node}}),{offset:'0',size:1});
  const json=Buffer.from(JSON.stringify(tree)),header=Buffer.alloc(16+Math.ceil(json.length/4)*4);
  header.writeUInt32LE(4,0);header.writeUInt32LE(header.length-8,4);
  header.writeUInt32LE(header.length-12,8);header.writeUInt32LE(json.length,12);
  json.copy(header,16);
  return Buffer.concat([header,Buffer.from('0')]);
}
function fixtureFile(file,data='fixture'){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,data,{mode:0o755});
}

for(const platform of ['win32','darwin'])test(platform+' DSH prefers explicit override, then desktop, then CLI across updates',t=>{
  const windows=platform==='win32';
  if(!windows&&process.platform==='win32')return t.skip('macOS application layout uses POSIX paths');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'DSH 检测 '));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root=path.join(dir,windows?'Programs/DeepSeek Harness':'Applications/DeepSeek Harness.app/Contents');
  const exe=path.join(root,windows?'DeepSeek Harness.exe':'MacOS/DeepSeek Harness');
  const resources=path.join(root,windows?'resources':'Resources');
  const archive=path.join(resources,'app.asar');
  const launcher=path.join(resources,'runtime/cli/bin',windows?'dsh.cmd':'dsh');
  const cli=path.join(dir,windows?'dsh.exe':'dsh');
  const explicit=path.join(dir,windows?'custom.exe':'custom');
  for(const f of [exe,launcher,cli,explicit])fixtureFile(f);
  fixtureFile(archive,asarFixture());
  const env={LOCALAPPDATA:dir,HOME:dir};
  // Do not let a real system-wide macOS install or registry affect the fixture.
  const desktop=opts=>windows?findDesktopDsh({...opts,readRegistry:()=>[]}):desktopDshLaunch(exe,opts)&&exe;
  const detect=(dirs=[dir])=>detectExternalDsh(dirs,{env,platform,desktop});
  assert.equal(detect(),exe);
  env.WANWU_DSH_PATH=explicit;
  assert.equal(detect(),explicit);
  fs.unlinkSync(explicit);
  assert.equal(detect(),exe);
  const moved='desktop/next/entry.cjs';
  fixtureFile(archive,asarFixture(moved));
  env.WANWU_DSH_PATH=exe;
  assert.equal(detect(),cli,'desktop entry disappeared during update');
  fixtureFile(launcher,windows?'"%RES%\\app.asar\\desktop\\next\\entry.cjs"':'"$resources/app.asar/desktop/next/entry.cjs"');
  assert.equal(detect(),exe);
  assert.equal(desktopDshLaunch(exe,{platform}).args[1],path.join(archive,moved));
  fixtureFile(launcher,'"app.asar/../outside.js"');
  assert.equal(detect(),cli);
  fixtureFile(launcher,'fixture');fixtureFile(archive,asarFixture().subarray(0,-1));
  assert.equal(detect(),cli,'truncated package');
  assert.equal(detect([]),null);
  fs.unlinkSync(archive);
  fixtureFile(launcher,'"app.asar/desktop/next/entry.cjs"');
  fixtureFile(path.join(archive,moved));
  assert.equal(detect(),exe,'Electron exposes archive members as files');
  fs.unlinkSync(path.join(archive,moved));
  assert.equal(detect(),cli);
});

test('desktop DSH uses the official Electron CLI without shell expansion or an inherited Electron flag',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'万物 DSH '));
  try{
    const root=path.join(dir,'Programs/DeepSeek Harness'),exe=path.join(root,'DeepSeek Harness.exe');
    fixtureFile(exe);fixtureFile(path.join(root,'resources/app.asar'),asarFixture());
    fixtureFile(path.join(root,'resources/runtime/cli/bin/dsh.cmd'));
    assert.equal(findDesktopDsh({env:{LOCALAPPDATA:dir},platform:'win32'}),exe);
    assert.equal(findDesktopDsh({env:{LOCALAPPDATA:dir,HOME:dir},platform:'darwin',exists:f=>f.startsWith(dir+path.sep)&&fs.existsSync(f)}),null);
    const desktop=desktopDshLaunch(exe,{platform:'win32'});
    const args=[...desktop.args,'web','--patch',path.join(dir,'中文 & %PATH%.json')];
    const launch=runtimeLaunch(exe,args,{platform:'win32',electronNode:true,env:{}});
    assert.deepEqual(launch.args,args);assert.equal(launch.command,exe);assert.equal(launch.env.ELECTRON_RUN_AS_NODE,'1');
    assert.equal(runtimeLaunch(exe,args,{env:{ELECTRON_RUN_AS_NODE:'1'}}).env.ELECTRON_RUN_AS_NODE,undefined);
    fs.unlinkSync(path.join(root,'resources/app.asar'));assert.equal(findDesktopDsh({env:{LOCALAPPDATA:dir},platform:'win32',readRegistry:()=>[]}),null);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('Windows detects a custom desktop installation before its first launch and resolves its official CMD entry',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'DSH 自定义 & '));
  try{
    const exe=path.join(dir,'DeepSeek Harness.exe'),launcher=path.join(dir,'resources/runtime/cli/bin/dsh.cmd');
    // No DSH profile, sessions, running process or first-run marker is present.
    fixtureFile(exe);fixtureFile(launcher);fixtureFile(path.join(dir,'resources/app.asar'),asarFixture());
    const options={env:{},platform:'win32'};
    const row={DisplayName:'DeepSeek Harness 0.2.1-rc.3',InstallLocation:dir};
    assert.equal(findDesktopDsh({...options,readRegistry:()=>[row]}),exe);
    assert.equal(findDesktopDsh({...options,readRegistry:()=>({...row,InstallLocation:'',DisplayIcon:`"${exe}",0`})}),exe);
    assert.equal(resolveRuntimeExecutable('dsh',launcher,{platform:'win32'}),exe);
    assert.equal(resolveRuntimeExecutable('claude',launcher,{platform:'win32'}),null);
    const arbitrary=path.join(dir,'dsh.cmd');fs.writeFileSync(arbitrary,'echo unsafe');
    assert.equal(resolveRuntimeExecutable('dsh',arbitrary,{platform:'win32'}),null);
    assert.equal(findDesktopDsh({...options,readRegistry:()=>[{...row,DisplayName:'Another App'}]}),null);
    assert.equal(findDesktopDsh({...options,readRegistry:()=>{throw Error('Registry unavailable');}}),null);
    assert.deepEqual(registeredDshCandidates(null),[]);
    fs.unlinkSync(path.join(dir,'resources/app.asar'));
    assert.equal(findDesktopDsh({...options,readRegistry:()=>[row]}),null);
    assert.equal(resolveRuntimeExecutable('dsh',launcher,{platform:'win32'}),null);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('Windows checks alternate Program Files roots without querying registry when found',()=>{
  for(const key of ['ProgramFiles','ProgramW6432','ProgramFiles(x86)']){
    const root=path.resolve('fixture-program-files'),exe=path.join(root,'DeepSeek Harness/DeepSeek Harness.exe');
    const files=new Set([exe,path.join(root,'DeepSeek Harness/resources/app.asar'),path.join(root,'DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd')]);
    assert.equal(findDesktopDsh({env:{[key]:root},platform:'win32',exists:file=>files.has(file),readRegistry:()=>{assert.fail('Unnecessary registry query');}}),exe);
  }
  assert.equal(findDesktopDsh({env:{},platform:'linux',readRegistry:()=>{assert.fail('Windows-only registry');}}),null);
});
