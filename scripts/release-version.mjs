import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

function parts(value) {
  if (!/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(value)) {
    throw Error('Expected a numeric major.minor.patch release version');
  }
  return value.split('.').map(Number);
}

export function nextVersion(current, target) {
  const from = parts(current);
  if (target !== undefined) {
    const to = parts(target);
    const first = to.findIndex((n, i) => n !== from[i]);
    if (first < 0 || to[first] < from[first]) throw Error('Target must be newer than ' + current);
    return target;
  }

  let [major, minor, patch] = from;
  // A legacy patch above 99 advances once, e.g. 1.2.621 -> 1.3.0.
  if (++patch >= 100) { patch = 0; minor++; }
  if (minor >= 100) return `${major + 1}.0.0`;
  return `${major}.${minor}.${patch}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [action, target, ...extra] = process.argv.slice(2);
  if (!['next', 'bump'].includes(action) || extra.length) {
    throw Error('Usage: npm run version:next or version:bump [-- 2.0.0]');
  }
  const read = file => JSON.parse(readFileSync(file, 'utf8'));
  const {version} = read('package.json');
  const next = nextVersion(version, target);
  if (action === 'next') {
    console.log(next);
  } else {
    const lock = read('package-lock.json');
    if (lock.version !== version || lock.packages?.['']?.version !== version) {
      throw Error('Package and lockfile versions differ');
    }
    // Run npm via Node so Windows does not need a shell to execute npm.cmd.
    if (!process.env.npm_execpath) throw Error('Run via npm run version:bump');
    execFileSync(process.execPath, [process.env.npm_execpath, 'version', next,
      '--no-git-tag-version', '--ignore-scripts'], {stdio: 'inherit'});
  }
}
