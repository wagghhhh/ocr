'use strict';

/** Configuration defaults and validation. Pure module: no Electron, so it can be unit-tested. */

const { TARGET_LANGS, OPENAI_PRESETS, ACP_PRESETS } = require('./presets');

function defaultConfig(picturesDir) {
  const openaiPreset = OPENAI_PRESETS[0];
  const acpPreset = ACP_PRESETS[0];
  return {
    version: 1,
    capture: {
      hotkey: 'Ctrl+Alt+A',
      hotkeySaveOnly: 'Ctrl+Alt+S',
      saveDir: picturesDir,
      fileNamePattern: 'ScreenWord-{yyyy}{MM}{dd}-{HH}{mm}{ss}',
    },
    ocr: { language: 'auto', scale: 'auto' },
    translate: { targetLang: 'zh-Hans', engine: 'openai', sendImage: false, timeoutSec: 90 },
    openai: {
      preset: openaiPreset.id,
      baseUrl: openaiPreset.baseUrl,
      apiKey: '',
      model: openaiPreset.model,
      supportsImage: openaiPreset.supportsImage,
      temperature: 0.2,
    },
    acp: {
      preset: acpPreset.id,
      command: acpPreset.command,
      args: acpPreset.args,
      cwd: '',
      permission: 'reject_once',
      timeoutSec: 180,
    },
    ui: { theme: 'light', font: 'default', reduceMotion: false },
    app: { minimizeToTray: true },
    window: { width: 1240, height: 800, x: null, y: null, maximized: false },
  };
}

const RANGES = {
  'translate.timeoutSec': [5, 600],
  'openai.temperature': [0, 2],
  'acp.timeoutSec': [10, 1800],
  'window.width': [1080, 7680],
  'window.height': [700, 4320],
};

const ENUMS = {
  'translate.engine': ['openai', 'acp'],
  'translate.targetLang': TARGET_LANGS.map((l) => l.id),
  'ocr.scale': ['auto', '1', '2', '3'],
  'acp.permission': ['reject_once', 'allow_once', 'allow_always'],
  'ui.theme': ['light', 'dark'],
  'openai.preset': OPENAI_PRESETS.map((p) => p.id),
  'acp.preset': ACP_PRESETS.map((p) => p.id),
};

function sanitizeValue(key, value, current) {
  if (key in ENUMS) return ENUMS[key].includes(value) ? value : current;
  if (key in RANGES) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(RANGES[key][1], Math.max(RANGES[key][0], n)) : current;
  }
  if (typeof current === 'boolean') return Boolean(value);
  if (typeof current === 'string') return typeof value === 'string' ? value.trim() : current;
  // A key whose default is null (window.x / window.y) becomes a number after the first save and must keep updating.
  if (typeof current === 'number') return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : current;
  if (current === null) return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
  return current;
}

/** Copy known keys from patch into target, validating each value against the default's type. */
function mergeSection(target, patch, prefix) {
  if (!patch || typeof patch !== 'object') return;
  for (const key of Object.keys(target)) {
    if (!(key in patch)) continue;
    const full = prefix + key;
    const current = target[key];
    const next = patch[key];
    if (current !== null && typeof current === 'object') mergeSection(current, next, full + '.');
    else target[key] = sanitizeValue(full, next, current);
  }
}

module.exports = { defaultConfig, mergeSection, RANGES, ENUMS };
