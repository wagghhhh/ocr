'use strict';

/**
 * Minimal Agent Client Protocol (ACP) client.
 *
 * ACP is JSON-RPC 2.0 over the stdio of a locally spawned agent process, one
 * JSON object per line. Spec: https://agentclientprotocol.com/protocol/v1/schema
 *
 * Client -> Agent requests : initialize, authenticate, session/new, session/prompt
 * Client -> Agent notice   : session/cancel
 * Agent -> Client notice   : session/update
 * Agent -> Client request  : session/request_permission (others are refused)
 */

const path = require('node:path');
const readline = require('node:readline');
const { spawn, execFileSync } = require('node:child_process');

function quoteArg(value) {
  const s = String(value);
  if (s.length > 0 && !/[\s"^&|<>()%!]/.test(s)) return s;
  return '"' + s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1') + '"';
}

function resolveWindowsCommand(command) {
  try {
    const out = execFileSync('where.exe', [command], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch (err) {
    return [];
  }
}

/**
 * Spawn an agent command. On Windows most CLIs are .cmd shims, which cannot be
 * executed directly, so those go through cmd.exe with a fully quoted line.
 */
function spawnAgent(command, args, options) {
  if (process.platform !== 'win32') return spawn(command, args, Object.assign({}, options, { shell: false }));
  const candidates = path.isAbsolute(command) ? [command] : resolveWindowsCommand(command);
  if (!candidates.length) throw new Error('找不到命令 "' + command + '"，请确认已安装并加入 PATH');
  const exe = candidates.find((c) => /\.(exe|com)$/i.test(c));
  if (exe) return spawn(exe, args, Object.assign({}, options, { shell: false }));
  const shim = candidates.find((c) => /\.(cmd|bat)$/i.test(c));
  if (shim) {
    const line = quoteArg(shim) + ' ' + args.map(quoteArg).join(' ');
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + line + '"'], Object.assign({}, options, { windowsHide: true, windowsVerbatimArguments: true }));
  }
  throw new Error('无法直接运行 "' + path.basename(candidates[0]) + '"，请改用同名的 .cmd 或 .exe');
}

function killTree(proc) {
  if (!proc || !proc.pid) return;
  if (process.platform === 'win32') {
    try {
      spawn('taskkill.exe', ['/pid', String(proc.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
      return;
    } catch (err) {
      /* fall through */
    }
  }
  try {
    proc.kill();
  } catch (err) {
    /* already gone */
  }
}

class AcpConnection {
  constructor(options) {
    this.command = options.command;
    this.args = options.args || [];
    this.cwd = options.cwd;
    this.proc = null;
    this.pending = new Map();
    this.nextId = 1;
    this.stderrTail = '';
    this.requestHandler = null;
    this.notificationHandler = null;
  }

  get running() {
    return Boolean(this.proc);
  }

  start() {
    if (this.proc) return;
    const proc = spawnAgent(this.command, this.args, { cwd: this.cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc = proc;
    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    this.rl = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });
    this.rl.on('line', (line) => this._onLine(line));
    proc.stderr.on('data', (chunk) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-4000);
    });
    proc.stdin.on('error', () => {});
    proc.on('error', (err) => this._fail(new Error('无法启动 ' + this.command + '：' + err.message)));
    proc.on('exit', (code, signal) => {
      this.proc = null;
      const tail = this.stderrTail.trim().split('\n').slice(-2).join(' | ');
      const how = code !== null ? '退出码 ' + code : '信号 ' + signal;
      this._fail(new Error(this.command + ' 已退出（' + how + '）' + (tail ? '：' + tail : '')));
    });
  }

  _fail(err) {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  _send(message) {
    if (!this.proc || !this.proc.stdin.writable) throw new Error('ACP 进程未运行');
    this.proc.stdin.write(JSON.stringify(message) + '\n');
  }

  _onLine(line) {
    const text = line.trim();
    if (!text) return;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch (err) {
      return;
    }
    if (msg.method) {
      if (msg.id !== undefined) this._onRequest(msg);
      else if (this.notificationHandler) this.notificationHandler(msg.method, msg.params || {});
      return;
    }
    if (msg.id === undefined) return;
    const entry = this.pending.get(msg.id);
    if (!entry) return;
    this.pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) {
      const err = new Error(msg.error.message || 'ACP 错误');
      err.code = msg.error.code;
      err.data = msg.error.data;
      entry.reject(err);
    } else {
      entry.resolve(msg.result);
    }
  }

  _onRequest(msg) {
    const reply = (result) => this._send({ jsonrpc: '2.0', id: msg.id, result });
    const fail = (code, message) => this._send({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
    if (!this.requestHandler) {
      fail(-32601, 'Method not found: ' + msg.method);
      return;
    }
    Promise.resolve()
      .then(() => this.requestHandler(msg.method, msg.params || {}))
      .then((result) => {
        if (result === null || result === undefined) fail(-32601, 'Method not found: ' + msg.method);
        else reply(result);
      })
      .catch((err) => fail(-32603, err.message || 'Internal error'));
  }

  request(method, params, timeoutMs = 60000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        const err = new Error('ACP 请求超时（' + Math.round(timeoutMs / 1000) + ' 秒）：' + method);
        err.timeout = true;
        reject(err);
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this._send({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  notify(method, params) {
    try {
      this._send({ jsonrpc: '2.0', method, params });
    } catch (err) {
      /* the process is gone; the pending request will fail */
    }
  }

  /** Stop the agent process (and its children) and reject everything still pending. */
  close() {
    const proc = this.proc;
    this.proc = null;
    if (!proc) return Promise.resolve();
    try {
      proc.stdin.end();
    } catch (err) {
      /* ignore */
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        killTree(proc);
        resolve();
      }, 1500);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

module.exports = { AcpConnection, spawnAgent, quoteArg };
