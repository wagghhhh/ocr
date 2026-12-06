'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeLine, normalizeLines, recognize } = require('../src/main/ocr');

function fakeWorker(responses) {
  const calls = [];
  return {
    calls,
    ocr: async (imagePath, options) => {
      calls.push(options);
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

const small = { text: 'a', lines: [{ text: 'a', rect: { x: 0, y: 0, w: 10, h: 16 } }], lang: 'zh-Hans-CN', scale: 1 };
const enlarged = { text: 'a b', lines: [{ text: 'a b', rect: { x: 0, y: 0, w: 20, h: 34 } }], lang: 'zh-Hans-CN', scale: 2 };
const large = { text: 'ok', lines: [{ text: 'ok', rect: { x: 0, y: 0, w: 40, h: 40 } }], lang: 'zh-Hans-CN', scale: 1 };

test('normalizeLine drops the spaces Windows OCR puts between CJK glyphs', () => {
  assert.equal(normalizeLine('屏 幕 取 词  翻 译'), '屏幕取词翻译');
  assert.equal(normalizeLine('你 好 world'), '你好 world');
  assert.equal(normalizeLine('Hello   ScreenWord'), 'Hello ScreenWord');
});

test('normalizeLines joins lines and falls back to the raw text', () => {
  assert.equal(normalizeLines([{ text: '你 好' }, { text: '  ' }, { text: 'world' }], ''), '你好\nworld');
  assert.equal(normalizeLines([], 'a\nb'), 'a\nb');
});

test('auto scale re-runs on an enlarged copy when the lines are small', async () => {
  const worker = fakeWorker([small, enlarged]);
  const result = await recognize(worker, 'x.png', { language: 'auto', scale: 'auto' });
  assert.equal(worker.calls.length, 2);
  assert.equal(worker.calls[1].scale, 2);
  assert.equal(result.text, 'a b');
  assert.match(result.note, /2×/);
});

test('auto scale keeps the first result when the lines are already large', async () => {
  const worker = fakeWorker([large]);
  const result = await recognize(worker, 'x.png', { language: 'auto', scale: 'auto' });
  assert.equal(worker.calls.length, 1);
  assert.equal(result.note, null);
});

test('a fixed scale never retries', async () => {
  const worker = fakeWorker([small]);
  await recognize(worker, 'x.png', { language: 'auto', scale: '1' });
  assert.equal(worker.calls.length, 1);
  assert.equal(worker.calls[0].scale, 1);
});

test('an OCR failure is reported to the caller', async () => {
  const worker = fakeWorker([new Error('engine missing')]);
  await assert.rejects(() => recognize(worker, 'x.png', {}), /engine missing/);
});
