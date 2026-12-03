import {PROVIDERS} from '../shared/providers.mjs';
import {randomUUID} from 'node:crypto';
import {validateRuntimeAnswer} from '../shared/runtime-questions.mjs';

const providers = PROVIDERS;

export function clearAntigravitySessionGrants(store, account) {
  if (!store.antigravitySessionGrants?.[account]) return;
  const next = {...store.antigravitySessionGrants};
  delete next[account];
  store.antigravitySessionGrants = next;
}

// Local to this computer/account. Never changes the Runtime's global config.
// New computers default to full access; an explicitly saved false stays in ask mode.
export function applyRuntimeAccess(adapter, getApprovals, provider) {
  const create = adapter.create.bind(adapter), run = adapter.run.bind(adapter);
  adapter.create = (cwd, options) => create(cwd, getApprovals().executionOptions(provider, options));
  adapter.run = (id, prompt, emit, options) => run(id, prompt, emit, getApprovals().executionOptions(provider, options));
  return adapter;
}
export class RuntimeApprovals {
  constructor({store, save, notify, timeoutMs = 300000}) {
    Object.assign(this, {store, save, notify, timeoutMs});
    this.pending = new Map();
    this.closed = false;
  }
  account() {
    return this.store.userId ? JSON.stringify([this.store.endpoint || '', this.store.userId]) : null;
  }
  settings(update, exceptId) {
    const account = this.account();
    if (update?.provider !== undefined) {
      if (!account || !providers.includes(update.provider) || typeof update.alwaysAllow !== 'boolean')
        throw Error('无效的创作授权设置');
      const previous = this.store.creationPermissions, grants = this.store.antigravitySessionGrants;
      if (update.provider === 'antigravity' && !update.alwaysAllow)
        clearAntigravitySessionGrants(this.store, account);
      this.store.creationPermissions = {...previous,
        [account]: {...previous?.[account], [update.provider]: update.alwaysAllow}};
      try { this.save(); } catch (error) {
        this.store.creationPermissions = previous;
        this.store.antigravitySessionGrants = grants;
        throw error;
      }
      if (update.alwaysAllow) this.allowPending(account, update.provider, exceptId);
    }
    return Object.fromEntries(providers.map(provider => [provider,
      !!account && this.store.creationPermissions?.[account]?.[provider] !== false]));
  }
  executionOptions(provider, options = {}) {
    // A computer's ask setting caps every task, including IM and remote sends.
    // A task can still explicitly request narrower workspace access.
    return {...options, access: this.settings()[provider] && options.access !== 'workspace' ? 'full' : 'workspace'};
  }
  grantKey(details) {
    if (!this.account() || details.kind !== 'permission' || details.questions) return null;
    if (details.approvalScope === 'creation' && providers.includes(details.provider)) return 'creation';
    const scope = [this.store.device?.id, details.projectId, details.sessionId, details.requesterId];
    if (!details.approvalScope && details.provider === 'antigravity' && details.commandId && scope.every(id => typeof id === 'string' && id.length))
      return JSON.stringify(scope);
    return null;
  }
  request({signal, ...details}) {
    if (this.closed || signal?.aborted) return Promise.resolve(false);
    const account = this.account(), grantKey = this.grantKey(details), canRemember = grantKey !== null;
    if (canRemember && (grantKey === 'creation' ? this.settings()[details.provider] :
      this.store.antigravitySessionGrants?.[account]?.[grantKey] === true)) return Promise.resolve(true);
    return new Promise(resolve => {
      const timeout = details.kind==='interaction' ? Math.max(60000,Math.min(details.interaction?.timeoutMs||900000,1800000)) : this.timeoutMs;
      const id = randomUUID(), expiresAt = Date.now() + timeout;
      const abort = () => this.finish(id, false, 'approval-expired');
      const timer = setTimeout(abort, timeout);
      this.pending.set(id, {resolve, timer, signal, abort, account, canRemember, grantKey, details, expiresAt});
      signal?.addEventListener('abort', abort, {once: true});
      this.notify({...details, type: 'approval', id, canRemember, expiresAt});
    });
  }
  finish(id, answer, type = 'approval-resolved') {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    pending.signal?.removeEventListener('abort', pending.abort);
    pending.resolve(answer);
    this.notify({type, id});
  }
  allowPending(account, provider, exceptId, grantKey = 'creation') {
    for (const [id, pending] of this.pending) {
      if (id !== exceptId && pending.account === account && pending.grantKey === grantKey && pending.details.provider === provider) {
        if (this.onAutomaticAnswer) this.onAutomaticAnswer(id);
        else this.finish(id, true);
      }
    }
  }
  answer({id, answer, remember = false}) {
    const pending = this.pending.get(id);
    if (!pending) throw Error('请求已结束');
    if (pending.account !== this.account()) throw Error('账号已切换，请重新发起操作');
    if (pending.details.kind==='interaction'||answer && typeof answer === 'object') answer = validateRuntimeAnswer(pending.details, answer);
    if(pending.details.kind==='interaction'&&answer!==false&&answer.submissionId!==id)throw Error('交互提交标识不匹配 / Interaction submission ID changed');
    if (remember) {
      if (answer !== true || !pending.canRemember || pending.grantKey !== this.grantKey(pending.details)) throw Error('此请求不能设置为始终允许');
      // Persist successfully before approving any waiting operation.
      if (pending.grantKey === 'creation') this.settings({provider: pending.details.provider, alwaysAllow: true}, id);
      else {
        const previous = this.store.antigravitySessionGrants, {account, grantKey} = pending;
        this.store.antigravitySessionGrants = {...previous, [account]: {...previous?.[account], [grantKey]: true}};
        try { this.save(); } catch (error) { this.store.antigravitySessionGrants = previous; throw error; }
        this.allowPending(account, pending.details.provider, id, grantKey);
      }
      this.finish(id, true);
    } else this.finish(id, answer);
    return {ok: true};
  }
  close() {
    this.closed = true;
    for (const id of this.pending.keys()) this.finish(id, false, 'approval-expired');
  }
}
