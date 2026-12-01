// Managed by Omni AI: Cursor session guidance.
// Cursor invokes this user hook after a tool. Only the ACP process launched by
// Omni has a live rendezvous. Never forward the tool's input, output or paths.
import net from 'node:net';
import { createInterface } from 'node:readline';
import path from 'node:path';

export const hookSource = new URL(import.meta.url);

async function hook() {
  const [port, token] = (process.env.OMNI_CURSOR_GUIDANCE || '').split(':');
  if (!/^\d{1,5}$/.test(port) || !/^[a-f0-9-]{36}$/.test(token || '')) return;
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 16 * 1024 * 1024) return;
    chunks.push(chunk);
  }
  const event = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!['postToolUse', 'postToolUseFailure'].includes(event.hook_event_name) ||
      !event.conversation_id || event.subagent_id || event.parent_conversation_id ||
      (event.session_id && event.session_id !== event.conversation_id)) return;

  const socket = net.createConnection({ host: '127.0.0.1', port: Number(port) });
  socket.on('error', () => {});
  socket.setTimeout(8000, () => socket.destroy());
  const lines = createInterface({ input: socket });
  let offered = false, committed = false;
  try {
    socket.write(JSON.stringify({ token, session: event.conversation_id, tool: event.tool_use_id }) + '\n');
    for await (const line of lines) {
      if (offered) {
        committed = line === 'committed';
        socket.end();
        break;
      }
      const context = JSON.parse(line);
      if (typeof context === 'string' && context.length) {
        await new Promise((resolve, reject) => process.stdout.write(
          JSON.stringify({ additional_context: context }) + '\n',
          error => error ? reject(error) : resolve(),
        ));
        offered = true;
        socket.write('received\n');
      } else {
        socket.end();
        break;
      }
    }
  } finally {
    if (offered && !committed) process.exitCode = 1;
    lines.close();
    if (!socket.writableEnded) socket.destroy();
  }
}

if (path.basename(process.argv[1] || '') === 'omni-guidance-v1.mjs') {
  await hook().catch(() => {});
}
