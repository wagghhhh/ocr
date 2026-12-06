'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { chatCompletion, listModels, dataUrl, joinUrl, stripReasoning } = require('../src/main/translate/openai');

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => handler(req, res, body));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1' }));
  });
}

test('joinUrl, dataUrl and stripReasoning', () => {
  assert.equal(joinUrl('https://api.example.com/v1/', '/chat/completions'), 'https://api.example.com/v1/chat/completions');
  assert.equal(dataUrl('image/png', 'ABC'), 'data:image/png;base64,ABC');
  assert.equal(stripReasoning('<think>hidden</think> visible '), 'visible');
  assert.equal(stripReasoning('<think>only thinking'), '');
});

test('chatCompletion posts the OpenAI-compatible body and returns the answer', async () => {
  let seen = null;
  const { server, baseUrl } = await startServer((req, res, body) => {
    seen = { url: req.url, auth: req.headers.authorization, json: JSON.parse(body) };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: '你好' } }], usage: { total_tokens: 9 } }));
  });
  try {
    const result = await chatCompletion({
      baseUrl, apiKey: 'sk-test', model: 'm', temperature: 0.2,
      messages: [{ role: 'user', content: 'hi' }], timeoutMs: 5000,
    });
    assert.equal(seen.url, '/v1/chat/completions');
    assert.equal(seen.auth, 'Bearer sk-test');
    assert.equal(seen.json.model, 'm');
    assert.equal(seen.json.stream, false);
    assert.equal(seen.json.temperature, 0.2);
    assert.deepEqual(seen.json.messages, [{ role: 'user', content: 'hi' }]);
    assert.equal(result.text, '你好');
    assert.deepEqual(result.usage, { total_tokens: 9 });
  } finally {
    server.close();
  }
});

test('an image message carries a data URL', async () => {
  let seen = null;
  const { server, baseUrl } = await startServer((req, res, body) => {
    seen = JSON.parse(body);
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  });
  try {
    await chatCompletion({
      baseUrl, apiKey: '', model: 'm', temperature: 0,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'read' }, { type: 'image_url', image_url: { url: dataUrl('image/png', 'IMG') } }] }],
      timeoutMs: 5000,
    });
    assert.equal(seen.messages[0].content[1].image_url.url, 'data:image/png;base64,IMG');
    assert.equal(seen.messages[0].content[1].type, 'image_url');
  } finally {
    server.close();
  }
});

test('errors from the provider are surfaced with the status code', async () => {
  const { server, baseUrl } = await startServer((req, res) => {
    res.statusCode = 401;
    res.end('{"error":"bad key"}');
  });
  try {
    await assert.rejects(
      () => chatCompletion({ baseUrl, apiKey: 'x', model: 'm', messages: [], timeoutMs: 5000 }),
      /HTTP 401/
    );
  } finally {
    server.close();
  }
});

test('an empty answer is an error, and reasoning content is accepted as a fallback', async () => {
  const { server, baseUrl } = await startServer((req, res) => {
    res.end(JSON.stringify({ choices: [{ message: { content: '' } }] }));
  });
  try {
    await assert.rejects(() => chatCompletion({ baseUrl, apiKey: '', model: 'm', messages: [], timeoutMs: 5000 }), /空内容/);
  } finally {
    server.close();
  }
  const second = await startServer((req, res) => {
    res.end(JSON.stringify({ choices: [{ message: { reasoning_content: 'from reasoning' } }] }));
  });
  try {
    const result = await chatCompletion({ baseUrl: second.baseUrl, apiKey: '', model: 'm', messages: [], timeoutMs: 5000 });
    assert.equal(result.text, 'from reasoning');
  } finally {
    second.server.close();
  }
});

test('listModels reads the data array', async () => {
  const { server, baseUrl } = await startServer((req, res) => {
    assert.equal(req.url, '/v1/models');
    res.end(JSON.stringify({ data: [{ id: 'a' }, { id: 'b' }] }));
  });
  try {
    assert.deepEqual(await listModels({ baseUrl, apiKey: 'k' }), ['a', 'b']);
  } finally {
    server.close();
  }
});
