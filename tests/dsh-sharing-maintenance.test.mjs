import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parse} from 'yaml';
import {dshSharingSettings,dshSharingHealth} from '../lib/desktop/dsh-sharing-settings.mjs';

function fixture(t){
  const home=mkdtempSync(path.join(tmpdir(),'wanwu-sharing-maintenance-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const file=path.join(home,'profiles','desktop','cordis.patch.yml');
  return {home,file,run:action=>dshSharingSettings(action,home)};
}
test('startup never opts in a missing or disabled profile',t=>{
  const {file,run}=fixture(t);
  assert.deepEqual(run('maintain'),{enabled:false});
  assert.equal(existsSync(file),false);
  run('enable');
  const doc=parse(readFileSync(file,'utf8'));
  doc[0].insert[0].disabled=true;
  const original=JSON.stringify(doc);
  writeFileSync(file,original);
  assert.deepEqual(run('maintain'),{enabled:false});
  assert.equal(readFileSync(file,'utf8'),original);
});
test('current configuration is idempotent and distinct from a live connection',async t=>{
  const {file,home,run}=fixture(t);
  run('enable');
  const original=readFileSync(file,'utf8');
  assert.deepEqual(run('maintain'),{enabled:true,plugin:'current'});
  assert.deepEqual(await dshSharingHealth(home,home),{enabled:true,plugin:'current',connected:false});
  assert.equal(readFileSync(file,'utf8'),original);
});
test('local edits and unknown builds cannot be replaced by automatic refresh',t=>{
  const {file,run}=fixture(t);
  run('enable');
  const original=readFileSync(file,'utf8');
  const doc=parse(original),entry=doc[0].insert[0];
  const module=fileURLToPath(entry.name);
  writeFileSync(module,'// edited');
  assert.equal(run('maintain').plugin,'unmanaged');
  assert.equal(readFileSync(module,'utf8'),'// edited');
  assert.equal(readFileSync(file,'utf8'),original);
  entry.name=entry.name.replace(/\/[0-9a-f]{64}\//,'/'+'0'.repeat(64)+'/');
  const custom=JSON.stringify(doc);
  writeFileSync(file,custom);
  assert.equal(run('maintain').plugin,'unmanaged');
  assert.equal(readFileSync(file,'utf8'),custom);
});
