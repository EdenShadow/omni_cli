import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync, realpathSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {client} from '../src/client.mjs';

test('project members can select a folder outside a CLI workspace unless the owner restricted sharing', {
  skip: !process.env.OMNI_WANWU_SOURCE,
  timeout: 60000,
}, async t => {
  const source = path.join(process.env.OMNI_WANWU_SOURCE, 'tests/helpers/scene-assistant-fixture.mjs');
  const {fixture, until} = await import(pathToFileURL(source));
  let deviceNumber = 0;
  const f = await fixture({
    createBridge({store, dataDir, save, notify}) {
      if (++deviceNumber === 2) store.fileAccessByUser = {[store.userId]: 'imported'};
      const original = process.env.WANWU_RUNTIME_DIR;
      process.env.WANWU_RUNTIME_DIR = path.join(dataDir, 'runtime');
      try {
        return client({store, directory: dataDir, save}, notify);
      } finally {
        if (original === undefined) delete process.env.WANWU_RUNTIME_DIR;
        else process.env.WANWU_RUNTIME_DIR = original;
      }
    },
  });
  t.after(() => f.close());
  const [fresh, restricted] = f.devices;
  const sibling = path.join(f.dir, 'unimported');
  mkdirSync(path.join(sibling, 'drafts'), {recursive: true});

  async function request(device, input, token = f.other.token) {
    const endpoint = `/projects/${f.project.id}/devices/${device.bound.device.id}/workbench`;
    const {id} = await f.call(endpoint, token, 'POST', {id: randomUUID(), ...input});
    return until(async () => {
      const result = await f.call(`/workbench/requests/${id}`, token);
      if (result.status === 'failed') throw Error(result.error);
      return result.status === 'done' && result;
    });
  }

  const browse = {action: 'browse', path: sibling};
  const listing = await request(fresh, browse);
  assert.equal(listing.path, realpathSync(sibling));
  assert.ok(listing.directories.some(entry => entry.name === 'drafts'));
  const {folder} = await request(fresh, {action: 'use-folder', provider: 'codex', path: sibling});
  const {sessionId} = await request(fresh, {action: 'create-session', folderId: folder.id});
  assert.equal(fresh.b.mappings[sessionId].cwd, realpathSync(sibling));
  assert.equal((await request(restricted, {action: 'browse'})).virtual, true);
  await assert.rejects(request(restricted, browse), /Only imported project folders/);
  const outsider = await f.call('/auth/register', null, 'POST', {
    username: 'picker_outsider', password: 'test-password-only',
  });
  await assert.rejects(request(fresh, browse, outsider.token), {status: 403});
});
