import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createServer} from 'node:http';
import {canvasCommand} from '../src/canvas-command.mjs';

test('canvas lock commands use the signed-in account, exact canvas and observed revision', async t => {
  const project = randomUUID(), canvas = randomUUID(), base = `/api/projects/${project}/canvases/${canvas}`;
  let canManage = true, conflict = false;
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push([req.method, req.url, req.headers.authorization, JSON.parse(Buffer.concat(chunks).toString() || 'null')]);
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') res.end(JSON.stringify({personalSessionLock: {locked: false, revision: 7, canManage}}));
    else if (conflict) {res.statusCode = 409; res.end(JSON.stringify({error: 'Session lock changed'}));}
    else res.end(JSON.stringify({locked: requests.at(-1)[3].locked, revision: 8}));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const directory = await mkdtemp(path.join(os.tmpdir(), 'omni-lock-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const store = {token: 'account', deviceToken: 'device', userId: randomUUID(), endpoint: 'http://127.0.0.1:' + server.address().port};
  await writeFile(path.join(directory, 'state.json'), JSON.stringify(store));
  const run = action => canvasCommand({directory, store}, [action, project, canvas]);
  const get = ['GET', base, 'Bearer account', null];
  await run('lock-status');
  assert.deepEqual(requests.splice(0), [get]);
  for (const action of ['lock', 'unlock']) {
    await run(action);
    assert.deepEqual(requests.splice(0), [get, ['PUT', base + '/personal-session-lock', 'Bearer account', {locked: action === 'lock', revision: 7}]]);
  }
  conflict = true;
  await assert.rejects(run('lock'), {status: 409});
  assert.equal(requests.splice(0).length, 2);
  canManage = false;
  await assert.rejects(run('lock'), /Only the canvas creator/);
  assert.deepEqual(requests, [get]);
});
