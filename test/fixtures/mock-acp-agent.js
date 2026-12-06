'use strict';

/**
 * A minimal ACP agent for the tests. Behaviour is switched with env vars:
 *   MOCK_IMAGE=1        advertise image prompt support
 *   MOCK_AUTH=1         require authenticate() before session/new
 *   MOCK_PERMISSION=1   ask for tool permission during the prompt
 *   MOCK_LOG=<file>     append every received request / permission answer as JSON lines
 */

const fs = require('node:fs');
const readline = require('node:readline');

const IMAGE = process.env.MOCK_IMAGE === '1';
const AUTH = process.env.MOCK_AUTH === '1';
const PERMISSION = process.env.MOCK_PERMISSION === '1';
const LOG = process.env.MOCK_LOG || '';
const log = (entry) => {
  if (LOG) fs.appendFileSync(LOG, JSON.stringify(entry) + '\n');
};

let authed = !AUTH;
let nextId = 1;
const pending = new Map();

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

function request(method, params) {
  const id = 'mock-' + nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    send({ jsonrpc: '2.0', id, method, params });
  });
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  const text = line.trim();
  if (!text) return;
  let msg;
  try {
    msg = JSON.parse(text);
  } catch (err) {
    return;
  }
  if (msg.method === undefined) {
    const resolve = pending.get(msg.id);
    if (resolve) {
      pending.delete(msg.id);
      resolve(msg);
    }
    return;
  }
  const { id, method, params } = msg;
  const reply = (result) => {
    if (id !== undefined) send({ jsonrpc: '2.0', id, result });
  };
  const fail = (code, message) => {
    if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code, message } });
  };

  switch (method) {
    case 'initialize':
      log({ method, params });
      reply({
        protocolVersion: 1,
        agentCapabilities: { loadSession: false, promptCapabilities: { image: IMAGE, audio: false, embeddedContext: false } },
        authMethods: AUTH ? [{ id: 'test-login', name: 'Test login' }] : [],
      });
      break;
    case 'authenticate':
      log({ method, params });
      authed = true;
      reply({});
      break;
    case 'session/new':
      log({ method, params });
      if (!authed) fail(-32000, 'Authentication required');
      else reply({ sessionId: 'mock-session-1' });
      break;
    case 'session/prompt': {
      log({ method, params });
      const blocks = params.prompt || [];
      const hasImage = blocks.some((b) => b.type === 'image');
      const promptText = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      if (PERMISSION) {
        const answer = await request('session/request_permission', {
          sessionId: params.sessionId,
          toolCall: { toolCallId: 't1', title: 'run a tool' },
          options: [
            { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
            { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
          ],
        });
        log({ method: 'session/request_permission', response: answer.result });
      }
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: params.sessionId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' } } },
      });
      const lastLine = promptText.split('\n').pop();
      const answer = /只回复两个字母/.test(promptText) ? 'OK' : '【译文】' + (hasImage ? 'IMAGE' : 'TEXT') + ' ' + lastLine;
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: answer } } },
      });
      reply({ stopReason: 'end_turn' });
      break;
    }
    case 'session/close':
      reply({});
      break;
    case 'session/cancel':
      break;
    default:
      fail(-32601, 'Method not found: ' + method);
  }
});
