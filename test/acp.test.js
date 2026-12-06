'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AcpEngine, choosePermission } = require('../src/main/translate/acp');
const { AcpConnection, quoteArg } = require('../src/main/acp-client');

const MOCK = path.join(__dirname, 'fixtures', 'mock-acp-agent.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-acp-'));

function agentConfig(extra = {}) {
  // The fixture path contains spaces, so it is passed as a JSON array (splitArgs accepts one).
  return Object.assign({ command: process.execPath, args: JSON.stringify([MOCK]), cwd: '', permission: 'reject_once', timeoutSec: 30 }, extra);
}

function withEnv(extra, run) {
  const saved = {};
  for (const [key, value] of Object.entries(extra)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  return Promise.resolve()
    .then(run)
    .finally(() => {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
}

function readLog(file) {
  return fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
}

const prepareImage = async () => 'BASE64PNG';
const base = { imagePath: 'x.png', target: '简体中文', timeoutMs: 20000, prepareImage };

test('quoteArg quotes only what cmd.exe needs quoted', () => {
  assert.equal(quoteArg('-y'), '-y');
  assert.equal(quoteArg('@zed-industries/codex-acp'), '@zed-industries/codex-acp');
  assert.equal(quoteArg('two words'), '"two words"');
});

test('choosePermission follows the policy', () => {
  const options = [{ optionId: 'a', kind: 'allow_once' }, { optionId: 'r', kind: 'reject_once' }];
  assert.deepEqual(choosePermission(options, 'reject_once'), { outcome: { outcome: 'selected', optionId: 'r' } });
  assert.deepEqual(choosePermission(options, 'allow_once'), { outcome: { outcome: 'selected', optionId: 'a' } });
  assert.deepEqual(choosePermission([{ optionId: 'a', kind: 'allow_always' }], 'allow_always'), { outcome: { outcome: 'selected', optionId: 'a' } });
  assert.deepEqual(choosePermission([], 'reject_once'), { outcome: { outcome: 'cancelled' } });
});

test('text translation collects agent_message_chunk updates', async () => {
  const engine = new AcpEngine();
  try {
    const result = await engine.translate(Object.assign({ text: 'Hello world', wantImage: false, config: agentConfig() }, base));
    assert.equal(result.mode, 'text');
    assert.equal(result.note, null);
    assert.equal(result.text, '【译文】TEXT Hello world');
    assert.equal(result.stopReason, 'end_turn');
  } finally {
    await engine.dispose();
  }
});

test('the image is sent when the agent advertises image support', async () => {
  const logFile = path.join(tmp, 'image.jsonl');
  const engine = new AcpEngine();
  try {
    await withEnv({ MOCK_IMAGE: '1', MOCK_LOG: logFile }, async () => {
      const result = await engine.translate(Object.assign({ text: 'Hello', wantImage: true, config: agentConfig() }, base));
      assert.equal(result.mode, 'image');
      assert.match(result.text, /^【译文】IMAGE/);
    });
    const prompt = readLog(logFile).find((e) => e.method === 'session/prompt');
    const image = prompt.params.prompt.find((b) => b.type === 'image');
    assert.deepEqual(image, { type: 'image', mimeType: 'image/png', data: 'BASE64PNG' });
  } finally {
    await engine.dispose();
  }
});

test('without image support the request falls back to OCR text', async () => {
  const engine = new AcpEngine();
  try {
    await withEnv({ MOCK_IMAGE: '0' }, async () => {
      const result = await engine.translate(Object.assign({ text: 'Hello', wantImage: true, config: agentConfig() }, base));
      assert.equal(result.mode, 'text');
      assert.match(result.note, /图片输入/);
      assert.equal(result.text, '【译文】TEXT Hello');
    });
  } finally {
    await engine.dispose();
  }
});

test('without image support and without OCR text the request fails clearly', async () => {
  const engine = new AcpEngine();
  try {
    await withEnv({ MOCK_IMAGE: '0' }, async () => {
      await assert.rejects(
        () => engine.translate(Object.assign({ text: '', wantImage: true, config: agentConfig() }, base)),
        /不支持图片输入/
      );
    });
  } finally {
    await engine.dispose();
  }
});

test('permission requests are answered by policy, default is reject', async () => {
  const rejectLog = path.join(tmp, 'perm-reject.jsonl');
  const allowLog = path.join(tmp, 'perm-allow.jsonl');
  // One agent process per policy: the environment is read when the harness starts.
  const rejecting = new AcpEngine();
  try {
    await withEnv({ MOCK_PERMISSION: '1', MOCK_LOG: rejectLog }, async () => {
      await rejecting.translate(Object.assign({ text: 'Hello', wantImage: false, config: agentConfig({ permission: 'reject_once' }) }, base));
    });
  } finally {
    await rejecting.dispose();
  }
  const allowing = new AcpEngine();
  try {
    await withEnv({ MOCK_PERMISSION: '1', MOCK_LOG: allowLog }, async () => {
      await allowing.translate(Object.assign({ text: 'Hello', wantImage: false, config: agentConfig({ permission: 'allow_once' }) }, base));
    });
  } finally {
    await allowing.dispose();
  }
  const rejected = readLog(rejectLog).find((e) => e.method === 'session/request_permission');
  const allowed = readLog(allowLog).find((e) => e.method === 'session/request_permission');
  assert.equal(rejected.response.outcome.optionId, 'reject');
  assert.equal(allowed.response.outcome.optionId, 'allow');
});

test('an auth_required error triggers authenticate and a retry', async () => {
  const logFile = path.join(tmp, 'auth.jsonl');
  const engine = new AcpEngine();
  try {
    await withEnv({ MOCK_AUTH: '1', MOCK_LOG: logFile }, async () => {
      const result = await engine.translate(Object.assign({ text: 'Hello', wantImage: false, config: agentConfig() }, base));
      assert.equal(result.text, '【译文】TEXT Hello');
    });
    const methods = readLog(logFile).map((e) => e.method);
    assert.ok(methods.includes('authenticate'));
    assert.equal(methods.filter((m) => m === 'session/new').length, 2);
  } finally {
    await engine.dispose();
  }
});

test('test() reports the negotiated capabilities', async () => {
  const engine = new AcpEngine();
  try {
    await withEnv({ MOCK_IMAGE: '1' }, async () => {
      const result = await engine.test(agentConfig());
      assert.equal(result.ok, true);
      assert.equal(result.reply, 'OK');
      assert.equal(result.agent.protocolVersion, 1);
      assert.equal(result.agent.image, true);
    });
  } finally {
    await engine.dispose();
  }
});

test('a missing command and a missing harness are reported', async () => {
  const engine = new AcpEngine();
  try {
    await assert.rejects(() => engine.test(agentConfig({ command: '' })), /启动命令/);
    await assert.rejects(() => engine.test(agentConfig({ command: 'sw-no-such-agent-xyz' })), /找不到命令/);
  } finally {
    await engine.dispose();
  }
});

test('the connection rejects pending requests when the agent exits', async () => {
  const connection = new AcpConnection({ command: process.execPath, args: ['-e', 'process.exit(3)'], cwd: os.tmpdir() });
  connection.start();
  await assert.rejects(() => connection.request('initialize', {}, 5000), /已退出/);
  await connection.close();
});
