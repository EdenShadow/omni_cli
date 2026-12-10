import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtemp, writeFile, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {AntigravityAdapter} from '../lib/desktop/antigravity-adapter.mjs';
import {supportsAntigravityFork} from '../lib/desktop/antigravity-fork.mjs';

const skip = !['darwin', 'linux'].includes(process.platform);

async function fixture(t, variant = '') {
  const cwd = await mkdtemp(path.join(tmpdir(), "wanwu fork 'fixture-"));
  t.after(() => rm(cwd, {recursive:true, force:true}));
  const executable = path.join(cwd, 'fake agy');
  const source = randomUUID();
  // Independently exercise the argv with spaces, terminal input, native
  // status-line transport, and a JSON-RPC replay. No model is involved.
  await writeFile(executable, `#!${process.execPath}
const {appendFileSync, readFileSync} = require('node:fs');
const {execSync} = require('node:child_process');
const variant = ${JSON.stringify(variant)}, source = ${JSON.stringify(source)};
const args = process.argv.slice(2);
if (args[0] === '--help') {
  console.log('  --conversation  Resume'); console.log('  --settings  Settings');
} else if (args[0] === 'acp') {
  let loaded;
  require('node:readline').createInterface({input:process.stdin}).on('line', line => {
    const {id,method,params} = JSON.parse(line);
    const reply = data => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...data})+'\\n');
    if (method === 'initialize') return reply({id,result:{protocolVersion:1,
      agentCapabilities:variant.startsWith('acp') ? {sessionCapabilities:{fork:{}}} : {},
    }});
    if (method === 'session/fork') {
      if (loaded !== source || params.sessionId !== source || require('node:fs').realpathSync(params.cwd) !== process.cwd()) process.exit(26);
      const child = require('node:crypto').randomUUID();
      appendFileSync('created', child+'\\n');
      if (variant === 'acp-error') return reply({id,error:{code:-32603,message:'Lost fork receipt'}});
      return reply({id,result:variant === 'acp-missing-id' ? {} : {sessionId:child}});
    }
    if (method !== 'session/load') return process.exit(23);
    loaded = params.sessionId;
    if (!['empty','acp-empty'].includes(variant)) {
      const text = params.sessionId === source || !variant.endsWith('mismatch') ? 'Native history' : 'Other history';
      for (const chunk of params.sessionId === source ? [text] : [text.slice(0,4),text.slice(4)]) {
        reply({method:'session/update',params:{sessionId:params.sessionId,update:{
          sessionUpdate:'user_message_chunk',content:{type:'text',text:chunk},
        }}});
      }
    }
    reply({id,result:{}});
  });
} else {
  if (args[0] !== '--conversation' || args[1] !== source || !process.stdin.isTTY) process.exit(24);
  appendFileSync('terminal-started', '1');
  const command = JSON.parse(args[3]).statusLine.command;
  function report(id) { execSync(command, {input:JSON.stringify({conversation_id:id})}); }
  report(source);
  if (variant === 'setup') console.log('Choose your color scheme:');
  else console.log(variant === 'new-prompt' ? '❯ Type a message' : '────────\\n>\\n────────');
  process.stdin.setRawMode(true);
  let keys = '';
  process.stdin.on('data', data => {
    keys += data.toString();
    if (keys.includes('\\u0003')) process.exit(0);
    if (keys === '/fork') console.log('/fork   Create a branch of the current conversation');
    if (keys === '/fork\\r') {
      if (variant === 'setup') process.exit(25);
      const child = require('node:crypto').randomUUID();
      appendFileSync('created', child+'\\n');
      report(child);
      console.log('Forked conversation. To go back, use: /resume '+source);
    }
  });
}
`, {mode:0o700});
  return {adapter:new AntigravityAdapter(executable), cwd, source};
}

test('Concurrent native forks in the same directory return their own verified independent session ID', {skip}, async t => {
  const {adapter,cwd,source} = await fixture(t);
  const copies = await Promise.all([adapter.fork(source,cwd), adapter.fork(source,cwd)]);
  assert.equal(new Set(copies).size, 2);
  assert.ok(!copies.includes(source));
  assert.deepEqual(copies.sort(), (await readFile(path.join(cwd,'created'),'utf8')).trim().split('\n').sort());
});

test('ACP forks the loaded source and verifies the returned child without a terminal', {skip}, async t => {
  const {adapter,cwd,source} = await fixture(t,'acp');
  const child = await adapter.fork(source,cwd);
  assert.notEqual(child, source);
  assert.equal((await readFile(path.join(cwd,'created'),'utf8')).trim(), child);
  await assert.rejects(readFile(path.join(cwd,'terminal-started')), {code:'ENOENT'});
});

test('A failed or unverifiable ACP fork never retries in the terminal', {skip}, async t => {
  for (const [variant, expected] of [
    ['acp-error', /Lost fork receipt/], ['acp-missing-id', /verify forked conversation history/],
    ['acp-mismatch', /verify forked conversation history/], ['acp-empty', /no verifiable history/],
  ]) {
    const {adapter,cwd,source} = await fixture(t,variant);
    await assert.rejects(adapter.fork(source,cwd), expected);
    await assert.rejects(readFile(path.join(cwd,'terminal-started')), {code:'ENOENT'});
    if (variant === 'acp-empty') await assert.rejects(readFile(path.join(cwd,'created')), {code:'ENOENT'});
    else assert.equal((await readFile(path.join(cwd,'created'),'utf8')).trim().split('\n').length, 1);
  }
});

test('A legacy CLI with a different prompt layout can still fork the confirmed source', {skip}, async t => {
  const {adapter,cwd,source} = await fixture(t,'new-prompt');
  assert.notEqual(await adapter.fork(source,cwd), source);
});

test('Unfinished onboarding and an empty source history never issue a fork', {skip}, async t => {
  for (const variant of ['empty','setup']) {
    const {adapter,cwd,source} = await fixture(t,variant);
    await assert.rejects(adapter.fork(source,cwd), variant === 'empty' ? /no verifiable history/ : /Complete Antigravity CLI setup/);
    await assert.rejects(readFile(path.join(cwd,'created')), {code:'ENOENT'});
  }
});

test('A different child transcript is never returned as a verified native copy', {skip}, async t => {
  const {adapter,cwd,source} = await fixture(t,'mismatch');
  await assert.rejects(adapter.fork(source,cwd), /verify forked conversation history/);
});

test('Unsupported hosts and absent CLI binaries decline the fork capability', async () => {
  assert.equal(await supportsAntigravityFork(process.execPath,'win32'), false);
  assert.equal(await supportsAntigravityFork('/no/such/agy'), false);
});
