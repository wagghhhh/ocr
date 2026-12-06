'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { defaultConfig, mergeSection } = require('../src/main/config-schema');

test('unknown keys are ignored and values are validated against the defaults', () => {
  const config = defaultConfig('C:\\Pictures');
  mergeSection(config, {
    translate: { engine: 'bogus', timeoutSec: 99999, sendImage: 'yes' },
    capture: { hotkey: 42, saveDir: '  D:\\shots  ' },
    nope: 1,
  }, '');
  assert.equal(config.translate.engine, 'openai');
  assert.equal(config.translate.timeoutSec, 600);
  assert.equal(config.translate.sendImage, true);
  assert.equal(config.capture.hotkey, 'Ctrl+Alt+A');
  assert.equal(config.capture.saveDir, 'D:\\shots');
  assert.equal(config.nope, undefined);
});

test('numeric ranges are clamped and window position accepts whole pixels or null', () => {
  const config = defaultConfig('C:\\Pictures');
  mergeSection(config, { openai: { temperature: -3 }, acp: { timeoutSec: 1 }, window: { x: 120.6, y: null, width: 100, maximized: 1 } }, '');
  assert.equal(config.openai.temperature, 0);
  assert.equal(config.acp.timeoutSec, 10);
  assert.equal(config.window.x, 121);
  assert.equal(config.window.y, null);
  assert.equal(config.window.width, 1080);
  assert.equal(config.window.maximized, true);
});

test('valid values pass through unchanged', () => {
  const config = defaultConfig('C:\\Pictures');
  mergeSection(config, { translate: { engine: 'acp', targetLang: 'ja' }, ui: { theme: 'dark', font: 'KaiTi' } }, '');
  assert.equal(config.translate.engine, 'acp');
  assert.equal(config.translate.targetLang, 'ja');
  assert.equal(config.ui.theme, 'dark');
  assert.equal(config.ui.font, 'KaiTi');
});
