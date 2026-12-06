'use strict';

/**
 * Client for the native worker (src/native/worker.ps1): a long-lived Windows
 * PowerShell 5.1 process that performs GDI screen capture and Windows native
 * OCR. Requests and responses are newline-delimited JSON.
 */

const { spawn } = require('node:child_process');
const path = require('node:path');

const POWERSHELL = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe'
);
const DEFAULT_SCRIPT = path.join(__dirname, '..', 'native', 'worker.ps1');

class NativeWorker {
  constructor(options = {}) {
    this.scriptPath = options.scriptPath || DEFAULT_SCRIPT;
    this.log = options.log || (() => {});
    this.child = null;
    this.pending = new Map();
    this.nextId = 1;
    this.buffer = '';
    this.stderrTail = '';
    this.stopping = false;
  }

  get running() {
    return Boolean(this.child);
  }

  /** Spawn the worker process if it is not running yet. */
  start() {
    if (this.child) return Promise.resolve();
    this.stopping = false;
    return new Promise((resolve, reject) => {
      let settled = false;
      const child = spawn(
        POWERSHELL,
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: process.env }
      );
      this.child = child;
      this.buffer = '';

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => this._onStdout(chunk));
      child.stderr.on('data', (chunk) => {
        this.stderrTail = (this.stderrTail + chunk).slice(-2000);
        this.log('native worker stderr: ' + chunk.trim());
      });
      child.on('error', (err) => {
        this.child = null;
        this._failAll(err);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
      child.on('exit', (code, signal) => {
        this.child = null;
        const err = new Error(
          'native worker exited (code ' + code + ', signal ' + signal + ')' +
          (this.stderrTail ? ': ' + this.stderrTail.trim().split('\n').slice(-3).join(' | ') : '')
        );
        this._failAll(err);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
      child.stdin.on('error', (err) => this.log('native worker stdin: ' + err.message));
      // 'spawn' fires once the process exists; the first request waits for readiness.
      child.once('spawn', () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      });
    });
  }

  _onStdout(chunk) {
    this.buffer += chunk;
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (err) {
        this.log('native worker: unparsable line: ' + line.slice(0, 200));
        continue;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) continue;
      this.pending.delete(msg.id);
      if (msg.ok === false) entry.reject(new Error(msg.error || 'native worker error'));
      else entry.resolve(msg);
    }
  }

  _failAll(err) {
    for (const entry of this.pending.values()) entry.reject(err);
    this.pending.clear();
  }

  /** Send one command and wait for its response. */
  async request(cmd, params = {}, timeoutMs = 15000) {
    await this.start();
    const id = this.nextId++;
    const payload = JSON.stringify(Object.assign({ id, cmd }, params)) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('native worker timed out after ' + timeoutMs + ' ms: ' + cmd));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.child.stdin.write(payload, 'utf8');
    });
  }

  ping(timeoutMs = 30000) {
    return this.request('ping', {}, timeoutMs);
  }

  languages() {
    return this.request('languages', {}, 30000);
  }

  /** Capture the whole monitor that contains the physical point (x, y) into a BMP file. */
  capture(point, outFile) {
    return this.request('capture', { x: Math.round(point.x), y: Math.round(point.y), out: outFile }, 15000);
  }

  /** Crop a rectangle (physical pixels) out of an image file and save it as PNG. */
  crop(src, rect, outFile) {
    return this.request(
      'crop',
      { src, x: rect.x, y: rect.y, w: rect.w, h: rect.h, out: outFile },
      15000
    );
  }

  /** Shrink an image so that its longest side is at most maxDim, saving a PNG. */
  resize(src, maxDim, outFile) {
    return this.request('resize', { src, maxDim, out: outFile }, 30000);
  }

  /** Names of the font families installed on this machine. */
  fonts() {
    return this.request('fonts', {}, 30000);
  }

  /** Run Windows native OCR on an image file. */
  ocr(imagePath, options = {}) {
    return this.request(
      'ocr',
      { path: imagePath, lang: options.lang || 'auto', scale: options.scale || 1 },
      options.timeoutMs || 30000
    );
  }

  async stop() {
    const child = this.child;
    if (!child) return;
    this.stopping = true;
    try {
      await this.request('quit', {}, 2000);
    } catch (err) {
      /* the process may already be gone */
    }
    if (this.child === child) {
      child.kill();
      this.child = null;
    }
  }
}

module.exports = { NativeWorker, POWERSHELL };
