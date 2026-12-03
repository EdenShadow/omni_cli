import test from 'node:test';
import assert from 'node:assert/strict';
import {AcpAdapter} from '../lib/desktop/acp-adapter.mjs';
import {fileAccessPolicy} from '../lib/desktop/file-access.mjs';
import {folderPickerAccess} from '../src/folder-access.mjs';
import {access} from '../src/cli.mjs';
import {RuntimeApprovals,applyRuntimeAccess} from '../lib/desktop/approvals.mjs';

test('omni access can revoke saved Antigravity session approvals without touching other accounts',async()=>{
  const store={endpoint:'https://example.test',userId:'owner',token:'test-token',device:{id:'device'}};
  const state={store,save(){}};
  let request;
  const approvals=new RuntimeApprovals({...state,notify:event=>{if(event.type==='approval')request=event;}});
  const details={provider:'antigravity',kind:'permission',commandId:'turn',sessionId:'session',projectId:'project',requesterId:'member'};
  for(const user of ['owner','second']){
    store.userId=user;
    const pending=approvals.request(details);
    approvals.answer({id:request.id,answer:true,remember:true});assert.equal(await pending,true);
  }
  store.userId='owner';
  const ask=async(label,current)=>label.startsWith('AI command')?'1':current;
  await access(state,['cursor'],ask);assert.equal(await approvals.request(details),true);
  await access(state,['antigravity'],ask);
  const pending=approvals.request(details);assert.equal(approvals.pending.size,1);
  approvals.answer({id:request.id,answer:false});assert.equal(await pending,false);
  store.userId='second';assert.equal(await approvals.request(details),true);
  approvals.close();
});

test('binding defaults to full and an existing adapter observes task and device preferences',async()=>{
  const store={endpoint:'https://example.test',userId:'owner',token:'test-token'};
  const save=()=>{};
  const settings=new RuntimeApprovals({store,save,notify(){}});
  const bind=(providers,choice)=>access({store,save},providers,async(label,defaultValue)=>label.startsWith('AI command')?choice??defaultValue:defaultValue);
  await bind(['cursor','claude']);
  assert.equal(folderPickerAccess(store),'all');
  assert.equal(store.fileAccessByUser.owner,'imported');
  const adapter=applyRuntimeAccess({create:(_cwd,o)=>o,run:(_id,_prompt,_emit,o)=>o},()=>settings,'cursor');
  for(const access of ['full','workspace','full'])assert.equal(adapter.run('s','',()=>{},{access}).access,access);
  settings.settings({provider:'cursor',alwaysAllow:false});
  await bind(['cursor','claude','dsh']);
  assert.equal(adapter.run('s','',()=>{},{access:'full'}).access,'workspace');
  assert.equal(settings.settings().claude,true);
  assert.equal(settings.settings().dsh,true);
  await bind(['claude'],'1');
  await bind(['dsh'],'2');
  assert.equal(settings.settings().cursor,false);
  assert.equal(settings.settings().claude,false);
  await bind(['cursor'],'2');
  assert.equal(adapter.create('/tmp',{access:'full'}).access,'full');
  assert.equal(adapter.run('s','',()=>{},{mode:'plan'}).mode,'plan');
});

test('folder picker and transfer preferences remain independent across binding and existing accounts',async()=>{
  const store={endpoint:'https://one.test',userId:'owner',token:'fixture',fileAccessByUser:{owner:'imported'}};
  const state={store,save(){}};
  assert.equal(folderPickerAccess(store),'imported');
  const configure=(picker,sharing)=>access(state,['codex'],(label,current)=>{
    if(label.startsWith('Project members'))return picker||current;
    if(label.startsWith('Team file sharing'))return sharing||current;
    return current;
  });
  await configure('2');
  assert.equal(folderPickerAccess(store),'all');
  assert.equal(store.fileAccessByUser.owner,'imported');
  await configure('1','2');
  assert.equal(folderPickerAccess(store),'imported');
  assert.equal(store.fileAccessByUser.owner,'all');
  store.endpoint='https://two.test';
  assert.equal(folderPickerAccess(store),'all');
  store.endpoint='https://one.test';
  assert.equal(folderPickerAccess(store),'imported');
});

test('a picker override requires an authenticated actor on the correct device and project',()=>{
  const store={userId:'owner'};
  for(const missing of ['userId','deviceOwnerId','projectId']){
    const input={userId:'member',deviceOwnerId:'owner',projectId:'project',[missing]:undefined};
    assert.throws(()=>fileAccessPolicy(store,input,'all'));
  }
  assert.throws(()=>fileAccessPolicy(store,{userId:'member',deviceOwnerId:'other',projectId:'project'},'all'));
});

test('ACP grants individual file reads and edits in full mode and rejects mutations in plan mode',async()=>{
  const options=[{kind:'allow_once',optionId:'allow'},{kind:'reject_once',optionId:'deny'}];
  const signal=new AbortController().signal;
  for(const provider of ['antigravity','cursor']){
    let requests=0;
    const adapter=new AcpAdapter('fixture',async()=>{requests++;return false;},{provider,label:provider});
    const permission=async(mode,access,kind)=>(await adapter.permission({toolCall:{title:'A file outside the workspace',kind},options},{access,mode},signal)).outcome.optionId;
    assert.equal(await permission('code','full','read'),'allow');
    assert.equal(await permission('code','full','edit'),'allow');
    assert.equal(await permission('plan','full','read'),'allow');
    for(const kind of ['edit','delete','move','execute','other',undefined])
      assert.equal(await permission('plan','full',kind),'deny');
    assert.equal(requests,0);
    assert.equal(await permission('code','workspace','edit'),'deny');
    assert.equal(requests,1);
  }
});
