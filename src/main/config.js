'use strict';

const path = require('node:path');
const { app, safeStorage } = require('electron');
const { writeJsonAtomic, readJson } = require('./util');
const { defaultConfig, mergeSection } = require('./config-schema');
const { OPENAI_PRESETS, ACP_PRESETS } = require('./presets');

async function encryptSecret(value) {
  if (!value) return null;
  try {
    if (await safeStorage.isAsyncEncryptionAvailable()) {
      return { enc: (await safeStorage.encryptStringAsync(value)).toString('base64') };
    }
  } catch (err) {
    /* fall back to plain text below */
  }
  return { plain: value };
}

async function decryptSecret(stored) {
  if (!stored || typeof stored !== 'object') return '';
  if (stored.enc) {
    try {
      const buffer = Buffer.from(stored.enc, 'base64');
      let value = await safeStorage.decryptStringAsync(buffer);
      if (value.shouldReEncrypt) value = await safeStorage.decryptStringAsync(buffer);
      return value.result;
    } catch (err) {
      return '';
    }
  }
  return typeof stored.plain === 'string' ? stored.plain : '';
}

class ConfigStore {
  constructor(file) {
    this.file = file;
    this.data = null;
    this.pending = Promise.resolve();
  }

  async load() {
    const data = defaultConfig(app.getPath('pictures'));
    const raw = readJson(this.file, null);
    if (raw && typeof raw === 'object') mergeSection(data, raw, '');
    const stored = raw && raw.openai ? raw.openai.apiKey : null;
    data.openai.apiKey = typeof stored === 'string' ? stored : await decryptSecret(stored);
    if (!path.isAbsolute(data.capture.saveDir)) data.capture.saveDir = defaultConfig(app.getPath('pictures')).capture.saveDir;
    this.data = data;
    return data;
  }

  get() {
    return this.data;
  }

  update(patch) {
    mergeSection(this.data, patch, '');
    this.save();
    return this.data;
  }

  /** Apply a provider preset, keeping the API key. */
  applyPreset(kind, id) {
    if (kind === 'openai') {
      const preset = OPENAI_PRESETS.find((p) => p.id === id);
      if (!preset) return this.data;
      const patch = { openai: { preset: preset.id } };
      if (preset.id !== 'custom') {
        patch.openai.baseUrl = preset.baseUrl;
        patch.openai.model = preset.model;
        patch.openai.supportsImage = preset.supportsImage;
      }
      return this.update(patch);
    }
    const preset = ACP_PRESETS.find((p) => p.id === id);
    if (!preset) return this.data;
    const patch = { acp: { preset: preset.id } };
    if (preset.id !== 'custom') {
      patch.acp.command = preset.command;
      patch.acp.args = preset.args;
    }
    return this.update(patch);
  }

  /** Queue a write; writes are serialised so that the last update always wins. */
  save() {
    this.pending = this.pending.then(() => this._write()).catch((err) => {
      console.error('config save failed:', err);
    });
    return this.pending;
  }

  /** Resolves when every queued write has finished. */
  flush() {
    return this.pending;
  }

  async _write() {
    const out = JSON.parse(JSON.stringify(this.data));
    out.openai.apiKey = await encryptSecret(this.data.openai.apiKey);
    writeJsonAtomic(this.file, out);
  }
}

module.exports = { ConfigStore };
