import { execFile, spawn } from 'node:child_process';
import { constants, accessSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify, stripVTControlCharacters } from 'node:util';
import { runtimeSearchPath } from './runtime-launch.mjs';
import { antigravityProxyEnvironment } from './antigravity-proxy.mjs';

const scriptPath = '/usr/bin/script';
const exec = promisify(execFile);
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
export const nativeSessionId = new RegExp('^' + uuid + '$', 'i');

export async function supportsAntigravityFork(executable, platform = process.platform) {
  if (!['darwin', 'linux'].includes(platform) || !executable) return false;
  try {
    accessSync(executable, constants.X_OK);
    accessSync(scriptPath, constants.X_OK);
    if (platform === 'linux') {
      const script = await exec(scriptPath, ['--version'], {timeout:2500});
      if (!/util-linux/i.test(script.stdout)) return false;
    }
    const help = await exec(executable, ['--help'], {timeout:3500, maxBuffer:256 * 1024});
    const flags = help.stdout + help.stderr;
    return /^\s*--conversation\s/m.test(flags) && /^\s*--settings\s/m.test(flags);
  } catch { return false; }
}

// All dynamic paths, including the CLI binary, cross the shell via quoted
// environment variables. The status line applies to this process alone.
const runAgent = 'stty rows 42 cols 145 && exec "$WANWU_FORK_AGY" --conversation "$WANWU_FORK_SOURCE" --settings "$WANWU_FORK_SETTINGS"';
const reader = `let input = "";
process.stdin.setEncoding("utf8").on("data", chunk => { input += chunk; }).on("end", () => {
  const id = JSON.parse(input).conversation_id;
  if (/^${uuid}$/i.test(id))
    require("node:fs").appendFileSync(process.env.WANWU_FORK_RECEIPT, id + "\\n", {mode: 0o600});
});`;
const statusCommand = `ELECTRON_RUN_AS_NODE=1 "$WANWU_FORK_NODE" -e '${reader}'`;
const startupError = '请先在运行设备的终端打开 agy，完成首次设置后重试 / Complete Antigravity CLI setup on the device first';
const commands = [
  ['\x1b[6n','\x1b[1;1R'], ['\x1b]11;?', '\x1b]11;rgb:0000/0000/0000\x1b\\'],
  ['\x1b[?u','\x1b[?0u'], ['\x1b[c','\x1b[?1;2c'],
];

export async function forkInTerminal(executable, source, cwd) {
  if (!nativeSessionId.test(source))
    throw Error('此设备缺少 Antigravity 原生复制支持 / Native Antigravity fork is unavailable on this device');
  const proxy = await antigravityProxyEnvironment();
  const directory = await mkdtemp(path.join(tmpdir(), 'wanwu-agy-fork-'));
  const receipt = path.join(directory, 'ids');
  const env = {
    ...process.env, ...proxy, PATH: runtimeSearchPath(),
    SHELL: '/bin/sh', TERM: 'xterm-256color', COLORTERM: 'truecolor', WANWU_FORK_RECEIPT: receipt,
    WANWU_FORK_NODE: process.execPath, WANWU_FORK_AGY: executable, WANWU_FORK_SOURCE: source,
    WANWU_FORK_SETTINGS: JSON.stringify({statusLine:{type:'command',command:statusCommand,enabled:true}}),
    WANWU_FORK_RUN: runAgent,
  };
  // BSD script cannot read a libuv socket as its input. cat supplies a real
  // pipe. On Linux use util-linux script's command flag.
  const args = process.platform === 'darwin'
    ? ['-c', '/bin/cat | /usr/bin/script -q /dev/null /bin/sh -c "$WANWU_FORK_RUN"']
    : ['-qefc', runAgent, '/dev/null'];
  const proc = spawn(process.platform === 'darwin' ? '/bin/sh' : scriptPath, args, {
    cwd, env, stdio: ['pipe','pipe','ignore'], detached: true,
  });
  let screen = '', terminalError, exited = false;
  const closed = new Promise(resolve => proc.once('close', () => { exited = true; resolve(); }));
  proc.on('error', error => { terminalError = error; });
  proc.stdin.on('error', error => { terminalError = error; });
  proc.stdout.setEncoding('utf8').on('data', chunk => {
    for (const [query, response] of commands) {
      if (chunk.includes(query) && proc.stdin.writable) proc.stdin.write(response);
    }
    screen = (screen + chunk).slice(-65536);
  });

  const deadline = Date.now() + 25000;
  async function waitFor(check, message) {
    while (true) {
      if (terminalError) throw terminalError;
      const text = stripVTControlCharacters(screen);
      if (/Choose your color scheme:|Terms of Service & Data Use/.test(text)) throw Error(startupError);
      const result = await check(text);
      if (result) return result;
      if (exited || Date.now() > deadline) throw Error(message);
      await delay(60);
    }
  }
  const currentId = async () => {
    try { return (await readFile(receipt, 'utf8')).trim().split('\n').at(-1); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  };
  try {
    // The input box changes with the CLI version and theme. Its status line
    // identifies the conversation; the slash menu below confirms command mode.
    await waitFor(async text => text.trim() && await currentId() === source,
      'Antigravity 未在终端确认原会话 / Antigravity did not open the requested source session');
    screen = '';
    proc.stdin.write('/fork');
    await waitFor(async text => /fork\s+Create a branch of the current conversation/i.test(text.replace(/\s+/g, ' ')) && await currentId() === source,
      'Antigravity 未提供原生复制命令 / Native fork command is unavailable');
    screen = '';
    proc.stdin.write('\r');
    return await waitFor(async text => {
      if (!text.includes('Forked conversation.') || !text.includes('/resume ' + source)) return;
      const id = await currentId();
      if (id && id !== source && nativeSessionId.test(id)) return id;
    }, 'Antigravity 未确认独立副本 / Antigravity did not confirm a new independent session');
  } finally {
    if (!exited) {
      // Closing the terminal master also closes the CLI's controlling terminal.
      if (proc.stdin.writable) proc.stdin.end('\x03\x03');
      await Promise.race([closed, delay(450)]);
      if (!exited && proc.pid) {
        try { process.kill(-proc.pid, 'SIGTERM'); } catch {}
        await Promise.race([closed, delay(450)]);
        if (!exited) { try { process.kill(-proc.pid, 'SIGKILL'); } catch {} }
      }
    }
    await rm(directory, {recursive:true, force:true});
  }
}
