import { homedir } from 'node:os';
import { AcpAdapter } from './acp-adapter.mjs';
import { antigravityProxyEnvironment } from './antigravity-proxy.mjs';
import { runtimeSessionTitle } from '../shared/runtime-session-title.mjs';

const loginError = '请先在这台电脑运行 agy acp --login / Sign in with agy acp --login on this computer';
const catalogTTL = 5 * 60_000;

function selection(configs, category) {
  const id = category === 'thought_level' ? 'thinking_level' : category;
  return configs?.find(o => o.type === 'select' && (o.category === category || o.id === id));
}

function choices(option) {
  // ACP can group a select's values (for example by model family).
  return (option?.options || []).flatMap(o => o.options || [o]);
}

async function selectValue(client, sessionId, configs, category, value) {
  const option = selection(configs, category);
  if (!choices(option).some(choice => choice.value === value))
    throw Error('Antigravity 不支持所选设置 / Unavailable Antigravity setting: ' + value);
  if (option.currentValue === value) return configs;
  const result = await client.rpc('session/set_config_option', { sessionId, configId: option.id, value });
  if (selection(result.configOptions, category)?.currentValue !== value)
    throw Error('Antigravity 未确认所选设置 / Antigravity did not apply: ' + value);
  return result.configOptions;
}

function effortFields(configs) {
  const effort = selection(configs, 'thought_level');
  return {efforts: choices(effort).map(o => o.value), defaultEffort: effort?.currentValue};
}

async function configureMode(client, sessionId, session, requestedMode) {
  const target = requestedMode === 'plan' ? 'plan' : 'default';
  const config = selection(session.configOptions, 'mode');
  if (config?.currentValue === target) return session.configOptions;
  if (choices(config).some(o => o.value === target))
    return selectValue(client, sessionId, session.configOptions, 'mode', target);

  const modes = session.modes;
  if (modes?.currentModeId === target) return session.configOptions;
  if (modes?.availableModes?.some(mode => mode.id === target)) {
    await client.rpc('session/set_mode', {sessionId, modeId: target});
  } else if (requestedMode === 'plan') {
    throw Error('此 Antigravity 会话不支持计划模式 / Plan mode is unavailable in this Antigravity session');
  }
  return session.configOptions;
}

export class AntigravityAdapter extends AcpAdapter {
  constructor(executable, ask) {
    super(executable, ask, {provider: 'antigravity', label: 'Antigravity', loginError, resume: true, proxyEnvironment: antigravityProxyEnvironment});
    this.catalogs = new Map();
    this.catalogLoads = new Map();
  }

  async models(cwd = homedir()) {
    const cached = this.catalogs.get(cwd);
    if (cached?.expires > Date.now()) return cached.models;
    if (this.catalogLoads.has(cwd)) return this.catalogLoads.get(cwd);
    // Query as Wanwu. The terminal and some other ACP clients can see models
    // which the same signed-in account cannot select from this client.
    const load = this.withClient(cwd, async client => {
      const session = await client.rpc('session/new', {cwd, mcpServers: []});
      try {
        let configs = session.configOptions;
        const picker = selection(configs, 'model'), result = [];
        // Only this disposable session is reconfigured; never send it a prompt.
        for (const choice of choices(picker)) {
          configs = await selectValue(client, session.sessionId, configs, 'model', choice.value);
          result.push({
            id: choice.value, name: choice.name, default: choice.value === picker.currentValue,
            ...effortFields(configs),
          });
        }
        return result;
      } finally {
        if (client.capabilities?.sessionCapabilities?.close)
          await client.rpc('session/close', {sessionId: session.sessionId});
      }
    });
    this.catalogLoads.set(cwd, load);
    try {
      const models = await load;
      this.cacheCatalog(cwd, models);
      return models;
    } finally {
      this.catalogLoads.delete(cwd);
    }
  }

  cacheCatalog(cwd, models) {
    this.catalogs.delete(cwd);
    if (this.catalogs.size >= 16) this.catalogs.delete(this.catalogs.keys().next().value);
    this.catalogs.set(cwd, {models, expires: Date.now() + catalogTTL});
  }

  observeCatalog(cwd, configs) {
    const picker = selection(configs, 'model');
    if (!picker) return;
    const available = choices(picker), cached = this.catalogs.get(cwd);
    if (available.length === 1 && available[0].value === picker.currentValue) {
      this.cacheCatalog(cwd, [{
        id: picker.currentValue, name: available[0].name, default: true, ...effortFields(configs),
      }]);
    } else if (cached) {
      // Drop an outdated list if a newly opened session sees a different set.
      if (available.length !== cached.models.length || available.some((o,i) =>
        o.value !== cached.models[i].id || o.name !== cached.models[i].name)) this.catalogs.delete(cwd);
      else cached.models = cached.models.map(m => m.id === picker.currentValue ? {...m, ...effortFields(configs)} : m);
    }
  }

  async configure(client, sessionId, session, options, cwd) {
    let configs = await configureMode(client, sessionId, session, options.mode);
    this.observeCatalog(cwd, configs);
    if (options.model) configs = await selectValue(client, sessionId, configs, 'model', options.model);
    if (options.effort) await selectValue(client, sessionId, configs, 'thought_level', options.effort);
  }

  onUpdate(id, update, cwd) {
    if (update.sessionUpdate !== 'session_info_update') return;
    const previous = this.sessions.get(id), title = runtimeSessionTitle(update.title) || previous?.title;
    if (title) this.sessions.set(id, {
      provider: 'antigravity', localId: id, cwd, title,
      updated: Date.parse(update.updatedAt) || previous?.updated || 0,
    });
  }
}
