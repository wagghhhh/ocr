'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { formatFileName, uniqueFilePath, splitArgs, truncate, writeJsonAtomic, readJson } = require('../src/main/util');

test('formatFileName expands placeholders and removes invalid characters', () => {
  const d = new Date(2026, 11, 6, 23, 7, 5, 42);
  assert.equal(formatFileName('Shot-{yyyy}{MM}{dd}-{HH}{mm}{ss}', d), 'Shot-20261206-230705');
  assert.equal(formatFileName('{ms}-{unknown}', d), '042-{unknown}');
  assert.equal(formatFileName('a:b*c?', d), 'a-b-c-');
  assert.equal(formatFileName('', d), 'ScreenWord-20261206-230705');
});

test('uniqueFilePath appends a counter when the name is taken', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-util-'));
  try {
    fs.writeFileSync(path.join(dir, 'shot.png'), 'x');
    fs.writeFileSync(path.join(dir, 'shot-1.png'), 'x');
    assert.equal(path.basename(uniqueFilePath(dir, 'shot', '.png')), 'shot-2.png');
    assert.equal(path.basename(uniqueFilePath(dir, 'other', '.png')), 'other.png');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('splitArgs handles quotes and JSON arrays', () => {
  assert.deepEqual(splitArgs('--profile acp'), ['--profile', 'acp']);
  assert.deepEqual(splitArgs('-y @zed-industries/codex-acp'), ['-y', '@zed-industries/codex-acp']);
  assert.deepEqual(splitArgs('--flag "two words" tail'), ['--flag', 'two words', 'tail']);
  assert.deepEqual(splitArgs('["-y", "pkg name"]'), ['-y', 'pkg name']);
  assert.deepEqual(splitArgs('   '), []);
});

test('truncate shortens long text', () => {
  assert.equal(truncate('abcdef', 3), 'abc…');
  assert.equal(truncate('ab', 3), 'ab');
  assert.equal(truncate(null), '');
});

test('writeJsonAtomic round-trips and readJson falls back on bad input', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-util-'));
  try {
    const file = path.join(dir, 'nested', 'data.json');
    writeJsonAtomic(file, { a: 1, b: '中文' });
    assert.deepEqual(readJson(file, null), { a: 1, b: '中文' });
    fs.writeFileSync(file, '{not json');
    assert.deepEqual(readJson(file, { fallback: true }), { fallback: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
