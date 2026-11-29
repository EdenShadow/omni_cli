import { execFile } from 'node:child_process';
import { isIP } from 'node:net';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const hostname = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i;

function bypassRule(value) {
  const [address, prefix] = value.split('/');
  if (value.includes('/')) {
    const family = isIP(address);
    return family && /^\d+$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128)
      && value === address + '/' + prefix;
  }
  return value === '*' || isIP(value) || hostname.test(value.replace(/^\*?\./, ''));
}

export async function antigravityProxyEnvironment({
  platform = process.platform,
  env = process.env,
  readSettings = async () => (await exec('/usr/sbin/scutil', ['--proxy'], {timeout: 1500})).stdout,
} = {}) {
  if (platform !== 'darwin' || Object.keys(env).some(key => /^(https?|all)_proxy$/i.test(key))) return {};
  let settings;
  try {
    settings = await readSettings();
  } catch {
    return {};
  }
  // scutil indents top-level keys by two spaces. Scoped interface entries can
  // repeat these keys with a different proxy and must not override the default.
  const fields = Object.fromEntries(Array.from(settings.matchAll(/^  (\w+) : (.*)$/gm), m => [m[1], m[2].trim()]));
  // PAC, WPAD and the "simple hostnames" rule cannot be expressed by these
  // process-wide variables. Leave those configurations to the native CLI.
  if ([fields.ProxyAutoConfigEnable, fields.ProxyAutoDiscoveryEnable, fields.ExcludeSimpleHostnames].includes('1')) return {};
  const proxy = {};
  for (const scheme of ['HTTP', 'HTTPS']) {
    if (fields[scheme + 'Enable'] !== '1') continue;
    const host = fields[scheme + 'Proxy'] || '', port = Number(fields[scheme + 'Port']);
    if ((!hostname.test(host) && !isIP(host)) || !Number.isInteger(port) || port < 1 || port > 65535) return {};
    // Both macOS settings specify an HTTP proxy; HTTPS connections use CONNECT.
    proxy[scheme + '_PROXY'] = 'http://' + (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + port;
  }
  if (!Object.keys(proxy).length) return {};
  const exceptions = settings.match(/^  ExceptionsList : <array> \{\n((?:    \d+ : [^\n]*\n)*)  \}/m);
  if (fields.ExceptionsList && !exceptions) return {};
  const rules = exceptions ? Array.from(exceptions[1].matchAll(/^    \d+ : (.*)$/gm), m => m[1].trim()) : [];
  if (!rules.every(bypassRule)) return {};
  const bypass = [...new Set([...(env.NO_PROXY || '').split(','), ...(env.no_proxy || '').split(','), ...rules].map(v => v.trim()).filter(Boolean))];
  if (bypass.length) proxy.NO_PROXY = proxy.no_proxy = bypass.join(',');
  return proxy;
}
