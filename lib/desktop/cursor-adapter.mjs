import {readCursorQuota} from './cursor-quota.mjs';
import { homedir } from 'node:os';
import path from 'node:path';
import { realpath } from 'node:fs/promises';
import { CursorGuidance, installCursorGuidance } from './cursor-guidance.mjs';
import { bundledNode } from './dsh-paths.mjs';
import { runtimeSearchPath } from './runtime-launch.mjs';
import { AcpAdapter, cancelled } from './acp-adapter.mjs';
import { askRuntimeQuestion } from './runtime-question-flow.mjs';
import { runtimeAnswerValues } from '../shared/runtime-questions.mjs';

const loginError = '请先在这台电脑运行 agent login 或 cursor-agent login / Sign in on this computer with agent login or cursor-agent login';

function cursorFastOption(configs) {
  return configs?.find((o) => o.id === 'fast' && o.category === 'model_config' && o.type === 'select');
}

function offersFastValue(option, value) {
  return option?.options?.some((o) => (typeof o === 'string' ? o : o.value) === value);
}

export class CursorAdapter extends AcpAdapter {
  constructor(executable, ask) {
    super(executable, ask, {
      provider: 'cursor', label: 'Cursor', loginError,
      openGuidance: async () => {
        await installCursorGuidance();
        const channel = await CursorGuidance.open();
        // The official Cursor launcher includes Node alongside the executable.
        // Keep the user's PATH precedence and supply that runtime to its hook.
        const directory = path.dirname(await realpath(executable).catch(() => executable));
        const fallback = process.versions.electron ? bundledNode() : process.execPath;
        channel.env.PATH = [runtimeSearchPath(), directory, path.dirname(fallback)].join(path.delimiter);
        return channel;
      },
      // Older ACP schema validators discard unknown top-level capability keys.
      clientCapabilities: {subagents:{},_meta:{parameterizedModelPicker:true,subagents:{}}},
    });
  }
  canSteer(id) {
    const run = this.running.get(id);
    return !run?.controller.signal.aborted && !!run?.client?.guidance?.requestBoundary();
  }
  steer(id, prompt, options) {
    const run = this.running.get(id);
    if (!run?.client?.guidance || run.controller.signal.aborted) throw Error('Cursor turn has finished');
    return run.client.guidance.deliver(prompt, options);
  }
  quota(_model,_cwd,interactive) { return readCursorQuota(interactive); }
  async models() {
    const r = await this.withClient(homedir(), (c) => c.rpc('cursor/list_available_models', {}));
    return r.models.map((m) => {
      const level = m.configOptions?.find((o) => o.category === 'thought_level');
      const fast = cursorFastOption(m.configOptions);
      return {
        id: m.value,
        name: m.name,
        efforts: level?.options.map((o) => o.value) || [],
        defaultEffort: level?.currentValue,
        ...(offersFastValue(fast, 'false') && offersFastValue(fast, 'true')
          ? { fastTier: 'fast', defaultFast: fast.currentValue === 'true' }
          : {}),
      };
    });
  }
  async clientRequest(method, p, options, signal, emit) {
    const details = {
      provider: 'cursor',
      commandId: options.commandId,
      approvalScope: options.approvalScope,
      projectId: options.projectId,
      signal,
    };
    if (method === 'cursor/create_plan') {
      const approved = await this.ask({
        ...details,
        kind: 'confirmation',
        title: p.name || 'Cursor 计划',
        detail: (p.plan || p.overview || '').slice(0, 48000),
      });
      return { outcome: { outcome: approved === true ? 'accepted' : 'rejected' } };
    }
    if (method === 'cursor/ask_question') {
      const questions = p.questions.map((q) => ({
        id: q.id,
        question: q.prompt,
        multiSelect: !!q.allowMultiple,
        allowOther: false,
        options: q.options.map((o) => ({ label: o.label })),
      }));
      const value = await askRuntimeQuestion(
        this.ask,
        { ...details, kind: 'question', title: p.title || 'Cursor 需要你的回答', questions },
        emit,
      );
      if (value === false) return cancelled();
      const answers = p.questions.map((q, i) => ({
        questionId: q.id,
        selectedOptionIds: q.options
          .filter((o) => runtimeAnswerValues(value, questions[i], i).includes(o.label))
          .map((o) => o.id),
      }));
      return { outcome: { outcome: 'answered', answers } };
    }
  }
  async configure(c, id, session, options) {
    await c.rpc('session/set_mode', {
      sessionId: id,
      modeId: options.mode === 'plan' ? 'plan' : 'agent',
    });
    let configs = session.configOptions || [];
    // Changing model or effort can replace the ACP options for this session.
    const setConfig = async (configId, value) => {
      const result = await c.rpc('session/set_config_option', { sessionId: id, configId, value });
      configs = result?.configOptions || [];
    };
    if (options.model) await setConfig('model', options.model);
    if (options.effort) {
      const level = configs.find(
        (o) => o.category === 'thought_level' && o.options?.some((v) => v.value === options.effort),
      );
      if (!level) throw Error('此 Cursor 模型不支持所选推理强度');
      await setConfig(level.id, options.effort);
    }
    if (options.serviceTier != null && options.serviceTier !== 'default') {
      const value = { fast: 'true', standard: 'false' }[options.serviceTier];
      const fast = cursorFastOption(configs);
      if (!value || !offersFastValue(fast, value)) throw Error('此 Cursor 模型不支持所选速度档位');
      await setConfig(fast.id, value);
      if (cursorFastOption(configs)?.currentValue !== value) throw Error('Cursor 未确认所选速度档位');
    }
  }
}
