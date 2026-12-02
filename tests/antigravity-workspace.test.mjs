import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {importAll} from '../src/client.mjs';
import {RuntimeBridge} from '../lib/desktop/bridge.mjs';
import {AntigravityAdapter, antigravityWorkspacePath, repairAntigravityMappings} from '../src/antigravity-adapter.mjs';

function workspace(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'omni-agy-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const name = '万物 AI 100%';
  const cwd = path.join(root, name);
  mkdirSync(cwd);
  return {root, cwd, escaped: path.join(root, encodeURIComponent(name))};
}

test('Antigravity imports the local directory and resumes both native and saved paths', async t => {
  const {cwd, escaped} = workspace(t);
  const adapter = new AntigravityAdapter('unused', () => false);
  const bridge = Object.assign(Object.create(RuntimeBridge.prototype), {
    adapter: () => adapter, catalog: new Map(), store: {device: {id: 'device'}}, mappings: {}, workbench: {},
    request: async () => [{id: 'server', provider: 'antigravity', localId: 'native'}],
    persist() {},
  });
  const resumed = [];
  adapter.withClient = async (dir, fn) => fn({
    capabilities: {sessionCapabilities: {resume: true}},
    rpc: async (method, params) => {
      if (method === 'session/list') return {sessions: [{sessionId: 'native', cwd: escaped}]};
      assert.equal(method, 'session/resume');
      assert.equal(params.sessionId, 'native');
      assert.equal(dir, cwd);
      resumed.push(params.cwd);
      return {};
    },
  });
  adapter.configure = async () => {};
  adapter.promptTurn = async () => ({stopReason: 'end_turn'});
  assert.deepEqual(await importAll(bridge, 'project', ['antigravity']), {count: 1, errors: []});
  assert.equal(bridge.mappings.server.cwd, cwd);
  assert.equal((await adapter.metadata('native')).cwd, cwd);
  await adapter.run('native', '', () => {});
  await adapter.run('native', '', () => {}, {cwd: escaped});
  assert.deepEqual(resumed, [cwd, cwd]);
});

test('repairs legacy Antigravity mappings and history without changing other runtimes', t => {
  const {cwd, escaped} = workspace(t);
  const mappings = {one: {provider: 'antigravity', cwd: escaped,
    historyRuntimes: [{provider: 'antigravity', cwd: escaped}],
    priorRuntimes: [{provider: 'cursor', cwd: escaped}]}};
  assert.equal(repairAntigravityMappings(mappings), true);
  assert.equal(mappings.one.cwd, cwd);
  assert.equal(mappings.one.historyRuntimes[0].cwd, cwd);
  assert.equal(mappings.one.priorRuntimes[0].cwd, escaped);
  assert.equal(repairAntigravityMappings(mappings), false);
});

test('keeps ambiguous, inaccessible and structurally different paths as supplied', t => {
  const {root, escaped} = workspace(t);
  const longName = '测'.repeat(32);
  const longFolder = path.join(root, longName);
  mkdirSync(longFolder);
  assert.equal(antigravityWorkspacePath(path.join(root, encodeURIComponent(longName))), longFolder);
  mkdirSync(escaped);
  assert.equal(antigravityWorkspacePath(escaped), escaped);
  mkdirSync(path.join(root, 'outer', 'inner'), {recursive: true});
  for (const suffix of ['missing%20folder', '%2e%2e', 'outer%2Finner', 'outer%5Cinner', '%00', 'bad%xx']) {
    const cwd = path.join(root, suffix);
    assert.equal(antigravityWorkspacePath(cwd), cwd);
  }
  assert.equal(antigravityWorkspacePath('relative%20folder'), 'relative%20folder');
});
