import test from 'node:test';
import assert from 'node:assert/strict';
import {access} from '../src/cli.mjs';
import {RuntimeApprovals,applyRuntimeAccess} from '../lib/desktop/approvals.mjs';

test('binding defaults to full and an existing adapter observes task and device preferences',async()=>{
  const store={endpoint:'https://example.test',userId:'owner',token:'test-token'};
  const save=()=>{};
  const settings=new RuntimeApprovals({store,save,notify(){}});
  const bind=(providers,choice)=>access({store,save},providers,async(label,defaultValue)=>label.startsWith('AI command')?choice??defaultValue:defaultValue);
  await bind(['cursor','claude']);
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
