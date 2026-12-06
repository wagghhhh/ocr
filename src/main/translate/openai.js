'use strict';

/** OpenAI-compatible chat-completions client (text and image input). */

const { truncate } = require('../util');

function joinUrl(baseUrl, suffix) {
  return String(baseUrl || '').replace(/\/+$/, '') + suffix;
}

function dataUrl(mimeType, base64) {
  return 'data:' + mimeType + ';base64,' + base64;
}

/** Reasoning models wrap their answer in <think>...</think>; keep only the answer. */
function stripReasoning(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^<think>[\s\S]*$/i, '')
    .trim();
}

async function callJson(url, options, timeoutMs, what) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, Object.assign({ signal: controller.signal }, options));
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(what + '超时（' + Math.round(timeoutMs / 1000) + ' 秒）');
    throw new Error('无法连接' + what + '：' + err.message);
  } finally {
    clearTimeout(timer);
  }
  const body = await res.text();
  if (!res.ok) throw new Error(what + '返回 HTTP ' + res.status + '：' + truncate(body, 300));
  try {
    return JSON.parse(body);
  } catch (err) {
    throw new Error(what + '返回的不是 JSON：' + truncate(body, 200));
  }
}

async function chatCompletion(options) {
  const headers = { 'Content-Type': 'application/json' };
  if (options.apiKey) headers.Authorization = 'Bearer ' + options.apiKey;
  const data = await callJson(
    joinUrl(options.baseUrl, '/chat/completions'),
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: options.model,
        messages: options.messages,
        temperature: options.temperature,
        stream: false,
      }),
    },
    options.timeoutMs,
    '翻译接口'
  );
  const message = data && data.choices && data.choices[0] && data.choices[0].message;
  const content = stripReasoning(message && (message.content || message.reasoning_content));
  if (!content) throw new Error('翻译接口返回了空内容');
  return { text: content, usage: data.usage || null };
}

async function listModels(options) {
  const headers = {};
  if (options.apiKey) headers.Authorization = 'Bearer ' + options.apiKey;
  const data = await callJson(joinUrl(options.baseUrl, '/models'), { method: 'GET', headers }, options.timeoutMs || 20000, '模型列表接口');
  const list = Array.isArray(data && data.data) ? data.data : Array.isArray(data && data.models) ? data.models : [];
  return list.map((m) => String(m.id || m.name || '')).filter(Boolean);
}

module.exports = { chatCompletion, listModels, dataUrl, joinUrl, stripReasoning };
