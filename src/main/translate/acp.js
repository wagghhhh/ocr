'use strict';

/**
 * Translation through an ACP harness (dsh, codex-acp, claude-agent-acp, ...).
 * One agent process is kept alive; every translation gets a fresh session so
 * that no context leaks between captures.
 */

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { AcpConnection } = require('../acp-client');
const { splitArgs, truncate } = require('../util');

const PROTOCOL_VERSION = 1;
const CLIENT_INFO = { name: 'screenword', version: '0.1.0' };
const IDLE_MS = 10 * 60 * 1000;

function workspaceDir() {
  const dir = path.join(os.tmpdir(), 'screenword', 'acp-workspace');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function textPrompt(target, text) {
  return (
    '请把下面的文本翻译成' + target + '。' +
    '只输出译文，保持原有的换行与排版，不要添加任何解释。' +
    '这是一次纯翻译任务：不要调用任何工具，不要读写任何文件。\n\n' + text
  );
}

function imagePrompt(target) {
  return (
    '请识别图片中的全部文字，并把它们翻译成' + target + '。' +
    '只输出译文，按原文的行数逐行输出，不要添加任何解释。' +
    '这是一次纯翻译任务：不要调用任何工具，不要读写任何文件。'
  );
}

/** Pick a permission option without asking the user. Default policy refuses tool use. */
function choosePermission(options, policy) {
  const list = Array.isArray(options) ? options : [];
  const prefer =
    policy === 'allow_always' ? ['allow_always', 'allow_once']
      : policy === 'allow_once' ? ['allow_once', 'allow_always']
        : ['reject_once', 'reject_always'];
  for (const kind of prefer) {
    const option = list.find((o) => o.kind === kind);
    if (option) return { outcome: { outcome: 'selected', optionId: option.optionId } };
  }
  return { outcome: { outcome: 'cancelled' } };
}

class AcpEngine {
  constructor() {
    this.conn = null;
    this.key = null;
    this.initResult = null;
    this.idleTimer = null;
  }

  _touch() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.dispose().catch(() => {});
    }, IDLE_MS);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }

  async _ensure(config) {
    const key = [config.command, config.args, config.cwd].join('\u0000');
    if (this.conn && this.conn.running && this.key === key) {
      this._touch();
      return this.conn;
    }
    await this.dispose();
    if (!config.command) throw new Error('请先在「ACP」页面填写 Harness 启动命令');
    const cwd = config.cwd && path.isAbsolute(config.cwd) ? config.cwd : workspaceDir();
    const conn = new AcpConnection({ command: config.command, args: splitArgs(config.args), cwd });
    conn.start();
    this.conn = conn;
    this.key = key;
    try {
      this.initResult = await conn.request(
        'initialize',
        {
          protocolVersion: PROTOCOL_VERSION,
          clientInfo: CLIENT_INFO,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        },
        120000
      );
    } catch (err) {
      await this.dispose();
      throw err;
    }
    this._touch();
    return conn;
  }

  async _newSession(conn) {
    const params = { cwd: conn.cwd, mcpServers: [] };
    try {
      return await conn.request('session/new', params, 120000);
    } catch (err) {
      if (err.code !== -32000) throw err;
      const methods = (this.initResult && this.initResult.authMethods) || [];
      const agentMethod = methods.find((m) => !m.type || m.type === 'agent');
      if (!agentMethod) {
        throw new Error('该 Harness 需要先在终端里完成登录：' + methods.map((m) => m.name).join(' / '));
      }
      await conn.request('authenticate', { methodId: agentMethod.id }, 120000);
      return conn.request('session/new', params, 120000);
    }
  }

  _describe() {
    const caps = (this.initResult && this.initResult.agentCapabilities) || {};
    return {
      protocolVersion: this.initResult && this.initResult.protocolVersion,
      image: Boolean(caps.promptCapabilities && caps.promptCapabilities.image),
      loadSession: Boolean(caps.loadSession),
      authMethods: ((this.initResult && this.initResult.authMethods) || []).map((m) => m.name || m.id),
    };
  }

  async translate(options) {
    const { text, imagePath, wantImage, target, config, prepareImage } = options;
    const timeoutMs = options.timeoutMs || 180000;
    const conn = await this._ensure(config);
    const caps = (this.initResult && this.initResult.agentCapabilities) || {};
    const canImage = Boolean(caps.promptCapabilities && caps.promptCapabilities.image);

    let mode = 'text';
    let note = null;
    const blocks = [];
    if (wantImage) {
      if (canImage) {
        blocks.push({ type: 'image', mimeType: 'image/png', data: await prepareImage(imagePath) });
        mode = 'image';
      } else {
        note = '当前 Harness 未声明图片输入能力，已改用 OCR 文本';
      }
    }
    if (mode === 'text') {
      if (!text) throw new Error('OCR 未识别到文字，且当前 Harness 不支持图片输入');
      blocks.push({ type: 'text', text: textPrompt(target, text) });
    } else {
      blocks.push({ type: 'text', text: imagePrompt(target) });
    }

    const session = await this._newSession(conn);
    let answer = '';
    conn.requestHandler = (method, params) =>
      method === 'session/request_permission' ? choosePermission(params.options, config.permission) : null;
    conn.notificationHandler = (method, params) => {
      if (method !== 'session/update' || params.sessionId !== session.sessionId) return;
      const update = params.update || {};
      if (update.sessionUpdate === 'agent_message_chunk' && update.content && update.content.type === 'text') {
        answer += update.content.text;
      }
    };

    try {
      const result = await conn.request('session/prompt', { sessionId: session.sessionId, prompt: blocks }, timeoutMs);
      if (!answer.trim()) throw new Error('Harness 没有返回译文（停止原因：' + (result && result.stopReason) + '）');
      return { text: answer.trim(), mode, note, stopReason: result && result.stopReason };
    } catch (err) {
      if (err.timeout) conn.notify('session/cancel', { sessionId: session.sessionId });
      throw err;
    } finally {
      conn.requestHandler = null;
      conn.notificationHandler = null;
      conn.request('session/close', { sessionId: session.sessionId }, 10000).catch(() => {});
      this._touch();
    }
  }

  /** Start the harness, open a session and run a one-line prompt. */
  async test(config) {
    const started = Date.now();
    const conn = await this._ensure(config);
    const session = await this._newSession(conn);
    let answer = '';
    conn.requestHandler = (method, params) =>
      method === 'session/request_permission' ? choosePermission(params.options, config.permission) : null;
    conn.notificationHandler = (method, params) => {
      if (method !== 'session/update' || params.sessionId !== session.sessionId) return;
      const update = params.update || {};
      if (update.sessionUpdate === 'agent_message_chunk' && update.content && update.content.type === 'text') answer += update.content.text;
    };
    try {
      const result = await conn.request(
        'session/prompt',
        { sessionId: session.sessionId, prompt: [{ type: 'text', text: '请只回复两个字母：OK。不要调用任何工具。' }] },
        120000
      );
      return {
        ok: true,
        latencyMs: Date.now() - started,
        reply: truncate(answer.trim(), 120),
        stopReason: result && result.stopReason,
        agent: this._describe(),
      };
    } finally {
      conn.requestHandler = null;
      conn.notificationHandler = null;
      conn.request('session/close', { sessionId: session.sessionId }, 10000).catch(() => {});
      this._touch();
    }
  }

  async dispose() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const conn = this.conn;
    this.conn = null;
    this.key = null;
    this.initResult = null;
    if (conn) await conn.close();
  }
}

module.exports = { AcpEngine, choosePermission };
