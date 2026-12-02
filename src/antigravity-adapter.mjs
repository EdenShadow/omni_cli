import path from 'node:path';
import {lstatSync, statSync} from 'node:fs';
import {AntigravityAdapter as NativeAntigravityAdapter} from '../lib/desktop/antigravity-adapter.mjs';

// agy session/list may return a URL-escaped absolute path without a file: prefix.
export function antigravityWorkspacePath(cwd) {
  if (typeof cwd !== 'string' || !cwd.includes('%') || !path.isAbsolute(cwd)) return cwd;
  try {
    if (lstatSync(cwd, {throwIfNoEntry: false})) return cwd;
  } catch (error) {
    // Escaping one CJK character can grow its on-disk name from 3 to 9 bytes.
    if (error.code !== 'ENAMETOOLONG') return cwd;
  }
  try {
    const root = path.parse(cwd).root;
    const parts = cwd.slice(root.length).split(process.platform === 'win32' ? /[\\/]/ : '/');
    const decoded = parts.map(part => decodeURIComponent(part));
    if (decoded.some((part, index) => part !== parts[index] && (
      part === '.' || part === '..' || /[/\\\0]/u.test(part) ||
      (process.platform === 'win32' && part.includes(':'))
    ))) return cwd;
    const candidate = root + decoded.join(path.sep);
    if (candidate !== cwd && statSync(candidate, {throwIfNoEntry: false})?.isDirectory()) return candidate;
  } catch {
    // Keep the original value for malformed escapes and inaccessible directories.
  }
  return cwd;
}

export function repairAntigravityMappings(mappings) {
  let changed = false;
  for (const entry of Object.values(mappings || {})) {
    for (const segment of [entry, ...(entry.priorRuntimes || []), ...(entry.historyRuntimes || [])]) {
      if (segment.provider !== 'antigravity') continue;
      const cwd = antigravityWorkspacePath(segment.cwd);
      if (cwd !== segment.cwd) {
        segment.cwd = cwd;
        changed = true;
      }
    }
  }
  return changed;
}

export class AntigravityAdapter extends NativeAntigravityAdapter {
  async list(cursor) {
    const page = await super.list(cursor);
    // The list and the native metadata cache share these session objects.
    for (const session of page.sessions) session.cwd = antigravityWorkspacePath(session.cwd);
    return page;
  }

  run(id, prompt, emit, options = {}) {
    return super.run(id, prompt, emit, {...options, cwd: antigravityWorkspacePath(options.cwd)});
  }

  history(id, cwd) {
    // Older runtime segments can also come directly from a server history request.
    return super.history(id, antigravityWorkspacePath(cwd));
  }
}
