import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {EventEmitter} from 'node:events';
import {dshModelProfiles,desktopDshLaunch,findDesktopDsh} from '../lib/desktop/dsh-desktop.mjs';
import {mergeDshModelProviders} from '../lib/desktop/dsh-model-catalog.mjs';
import {serveDshHost} from '../lib/desktop/dsh-host-plugin.mjs';

function hostCall(sessionController,modelController,method){
  const input=new EventEmitter();
  const ctx={
    sessionController,on(){},effect(){},loader:{entries:()=>[]},
    get:key=>key==='modelController'?modelController:undefined,
  };
  return new Promise((resolve,reject)=>{
    serveDshHost(ctx,input,response=>{
      if(response.id!=='test')return;
      input.emit('close');
      if(response.error)reject(Error(response.error.message));
      else resolve(response.result);
    },()=>{});
    input.emit('line',JSON.stringify({id:'test',method}));
  });
}

test('model and quota requests use the available Harness catalog service and preserve its receiver',async()=>{
  const catalog={groups:[{id:'fixture',models:[{id:'test'}]}],default:{provider:'fixture',model:'test'}};
  for(const legacy of [true,false]){
    const service={count:0,[legacy?'modelCatalog':'catalog'](){this.count++;return catalog;}};
    const call=method=>hostCall(legacy?service:{},legacy?undefined:service,method);
    assert.deepEqual(await call('models'),catalog);
    assert.deepEqual(await call('quota'),[]);
    assert.equal(service.count,2);
  }
  await assert.rejects(hostCall({},undefined,'models'),/模型列表/);
  const failing={modelCatalog(){throw Error('catalog failed');}};
  await assert.rejects(hostCall(failing,{catalog:()=>catalog},'models'),/catalog failed/);
});

test('Mac system and user Applications use the packaged CLI with paths containing spaces',()=>{
  for(const prefix of ['/Applications','/Users/fixture/Applications']){
    const contents=prefix+'/DeepSeek Harness.app/Contents',exe=contents+'/MacOS/DeepSeek Harness';
    const files=new Set([exe,contents+'/Resources/app.asar',contents+'/Resources/runtime/cli/bin/dsh']);
    const options={platform:'darwin',env:{HOME:'/Users/fixture'},exists:file=>files.has(file)};
    assert.equal(findDesktopDsh(options),exe);
    assert.deepEqual(desktopDshLaunch(exe,options),{command:exe,args:['--expose-internals',contents+'/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js']});
    files.delete(contents+'/Resources/app.asar');assert.equal(findDesktopDsh(options),null);
  }
});

test('profile imports handle YAML, nested groups and overrides without importing executable tags or changing files',()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'wanwu profiles '));
  const write=(profile,name,text)=>{const file=path.join(home,'profiles',profile,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);return file;};
  try{
    write('desktop','cordis.yml',JSON.stringify([{id:'llm-pi-ai',config:{providers:{old:{models:[]}}}}]));
    const patch='- id: llm-pi-ai\n  config:\n    providers:\n      proxy:\n        api: anthropic-messages\n        apiKeyEnv: FIXTURE_KEY\n        models:\n          - id: claude-fixture\n- id: ui-settings\n  disabled: !!js process.exit(1)\n';
    const file=write('desktop','cordis.patch.yml',patch);
    write('tui','cordis.yml',JSON.stringify([{group:true,config:[{id:'llm-pi-ai',config:{providers:{terminal:{models:[{id:'gpt-fixture'}]}}}}]}]));
    const profiles=dshModelProfiles(home);
    assert.deepEqual(Object.keys(profiles[0].providers),['proxy']);assert.equal(profiles[1].providers.terminal.models[0].id,'gpt-fixture');assert.equal(fs.readFileSync(file,'utf8'),patch);
    write('desktop','cordis.patch.yml','- id: llm-pi-ai\n  disabled: true\n');assert.deepEqual(dshModelProfiles(home)[0].providers,{});
    write('desktop','cordis.patch.yml','- id: [invalid');assert.throws(()=>dshModelProfiles(home),/desktop.*模型配置/);
  }finally{fs.rmSync(home,{recursive:true,force:true});}
});

test('catalog deduplicates identical providers and isolates conflicting endpoints, credentials and model settings',()=>{
  const route={api:'openai-completions',baseURL:'https://fixture.invalid/v1',apiKeyEnv:'WEB_KEY',models:[{id:'shared'}]};
  const base={proxy:route,'wanwu-desktop-proxy':{...route,models:[{id:'reserved'}]}};
  const profiles=[{source:'desktop',providers:{proxy:{...route,apiKeyEnv:'DESKTOP_KEY'},unique:{...route,api:'anthropic-messages'}}},{source:'tui',providers:{proxy:structuredClone(route)}}];
  const snapshot=structuredClone({base,profiles}),result=mergeDshModelProviders(base,profiles);
  assert.deepEqual(Object.keys(result),['proxy','wanwu-desktop-proxy','wanwu-desktop-proxy-2','unique']);
  assert.equal(result.proxy.apiKeyEnv,'WEB_KEY');assert.equal(result['wanwu-desktop-proxy-2'].apiKeyEnv,'DESKTOP_KEY');assert.match(result['wanwu-desktop-proxy-2'].displayName,/desktop/);assert.deepEqual({base,profiles},snapshot);
  result.unique.models.push({id:'changed'});assert.deepEqual({base,profiles},snapshot);
});
