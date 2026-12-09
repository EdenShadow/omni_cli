import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {parse} from 'yaml';
const versions = JSON.parse(fs.readFileSync('bundled-skills/versions.json', 'utf8'));
for (const name of ['wanwu-canvas', 'wanwu-skills-sync']) {
  const dir = path.join('bundled-skills', name);
  const entry = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  const header = entry.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const meta = header && parse(header[1], {maxAliasCount: 0});
  if (meta?.name !== name || !versions[name] || meta.metadata?.version !== versions[name]) {
    throw Error(name + ': bundled skill version mismatch');
  }
  for (const [, file] of entry.matchAll(/\((references\/[\w./-]+\.md)(?:#[^)]*)?\)/g)) {
    if (!fs.existsSync(path.join(dir, file))) throw Error(name + ': missing ' + file);
  }
}
const files=[];
function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())walk(p);else if(p.endsWith('.mjs'))files.push(p);}}
for(const dir of ['bin','src','lib','scripts'])walk(dir);
for(const file of files)execFileSync(process.execPath,['--check',file],{stdio:'pipe'});
await import('../src/cli.mjs');
console.log(`Checked ${files.length} modules and CLI import graph`);
