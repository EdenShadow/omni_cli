import net from 'node:net';
import path from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { hookSource } from './cursor-guidance-hook.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const helper = 'omni-guidance-v1.mjs';
const events = ['postToolUse', 'postToolUseFailure'];

async function readOptional(file) {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// Cursor loads user hooks on session/new or session/load. Keep the same entry
// across desktop and headless installs and preserve all unrelated hook entries.
export async function installCursorGuidance(directory = path.join(homedir(), '.cursor')) {
  const hooksDir = path.join(directory, 'hooks');
  await mkdir(hooksDir, { recursive: true, mode: 0o700 });
  const script = path.join(hooksDir, helper);
  const source = await readFile(hookSource, 'utf8');
  const file = path.join(directory, 'hooks.json');
  const command = process.platform === 'win32' ? 'node "./hooks/' + helper + '"' :
    '(if [ -n "${OMNI_CURSOR_GUIDANCE:-}" ]; then node "$HOME/.cursor/hooks/' + helper + '"; fi)';
  // Both clients install identical entries. Atomic publication lets concurrent
  // first installs converge without leaving a stale lock after a crash.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const original = await readOptional(file);
      const config = original === null ? { version: 1, hooks: {} } : JSON.parse(original);
      if (config.version !== 1 || !config.hooks || typeof config.hooks !== 'object' ||
          Array.isArray(config.hooks)) throw Error('Unsupported Cursor hooks configuration');
      let changed = false;
      for (const event of events) {
        const entries = config.hooks[event] ?? [];
        if (!Array.isArray(entries)) throw Error('Invalid Cursor hook list');
        if (!entries.some(entry => entry?.command === command)) {
          config.hooks[event] = [...entries, { command, timeout: 10 }];
          changed = true;
        }
      }
      const installed = await readOptional(script);
      if (installed !== null && !installed.startsWith('// Managed by Omni AI: Cursor session guidance.\n')) {
        throw Error('Cursor guidance hook path is already in use');
      }
      if (installed !== source) {
        const tmp = script + '.' + randomUUID();
        try {
          await writeFile(tmp, source, { flag: 'wx', mode: 0o600 });
          await rename(tmp, script);
        } finally { await unlink(tmp).catch(() => {}); }
      }
      if (!changed) return;
      const info = original !== null ? await lstat(file) : null;
      if (info && !info.isFile()) throw Error('Cannot replace linked Cursor config');
      const tmp = file + '.' + randomUUID();
      try {
        await writeFile(tmp, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: info?.mode ?? 0o600 });
        if (original === null) {
          try { await link(tmp, file); }
          catch (error) { if (error.code === 'EEXIST') continue; throw error; }
        }
        else {
          if (await readOptional(file) !== original) continue;
          await rename(tmp, file);
        }
      } finally { await unlink(tmp).catch(() => {}); }
      return;
    } catch (error) {
      // Windows may briefly deny replacement while another installer reads or
      // replaces the same file. Re-read and merge on the next attempt instead
      // of retrying a rename with a potentially stale configuration snapshot.
      if (process.platform !== 'win32' || attempt === 2 ||
          !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      await delay(25 * (attempt + 1));
    }
  }
  throw Error('Cursor hooks changed during setup');
}

const boundaryClosed = () => Object.assign(Error('Cursor tool boundary closed'), { code: 'WANWU_STEER_BOUNDARY_CLOSED' });

export class CursorGuidance {
  static async open() {
    const channel = new CursorGuidance();
    channel.token = randomUUID();
    channel.sockets = new Set();
    channel.server = net.createServer(socket => channel.connect(socket));
    await new Promise((resolve, reject) => {
      channel.server.once('error', reject);
      channel.server.listen(0, '127.0.0.1', resolve);
    });
    channel.server.unref();
    channel.env = { OMNI_CURSOR_GUIDANCE: channel.server.address().port + ':' + channel.token };
    return channel;
  }
  activate(id, wake) {
    this.session = id;
    this.tools = new Set();
    this.wake = wake;
    wake?.();
  }
  observe(update) {
    if (!update.toolCallId || !this.tools) return;
    if (['completed', 'failed', 'cancelled'].includes(update.status)) this.tools.delete(update.toolCallId);
    else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') this.tools.add(update.toolCallId);
  }
  requestBoundary() {
    if (!this.slot) this.wanted = true;
    return !!this.slot;
  }
  connect(socket) {
    this.sockets.add(socket);
    socket.setTimeout(5500, () => socket.destroy());
    socket.on('error', () => {});
    let input = '', authenticated = false, ack;
    socket.on('close', () => {
      this.sockets.delete(socket);
      if (this.slot?.socket === socket) this.slot = null;
      ack?.reject(boundaryClosed());
    });
    socket.on('data', chunk => {
      input += chunk;
      if (input.length > 1024) return socket.destroy();
      if (!input.includes('\n')) return;
      const line = input.trim();
      input = '';
      if (authenticated) {
        if (line === 'received' && ack && !socket.writableEnded) {
          socket.end('committed\n', error => error ? ack.reject(boundaryClosed()) : ack.resolve());
        } else socket.end();
        return;
      }
      let request;
      try { request = JSON.parse(line); } catch { return socket.destroy(); }
      if (!this.session || request?.token !== this.token || request.session !== this.session ||
          !this.tools.has(request.tool) || !this.wanted || this.slot) return socket.end('null\n');
      authenticated = true;
      this.wanted = false;
      this.slot = {
        socket,
        send: context => new Promise((resolve, reject) => {
          ack = { resolve, reject };
          socket.write(JSON.stringify(context) + '\n');
        }),
      };
      this.wake?.();
    });
  }
  async deliver(prompt, { images } = {}) {
    const slot = this.slot;
    if (!slot || slot.socket.destroyed) throw boundaryClosed();
    this.slot = null;
    this.wanted = false;
    const context = 'New guidance from the user for the current task:\n' + prompt;
    // Cursor accepts up to 10,000 characters of text in a hook result.
    // Return unsupported input intact to the normal queue.
    if (images?.length || context.length > 10000 || !prompt?.trim()) {
      slot.socket.end('null\n');
      throw Error('Guidance needs a full Cursor prompt');
    }
    await slot.send(context);
  }
  close() {
    this.session = null;
    this.slot = null;
    for (const socket of this.sockets) socket.destroy();
    if (this.server.listening) this.server.close();
  }
}
