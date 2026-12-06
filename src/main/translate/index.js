'use strict';

/** Translation entry point: builds the prompt and dispatches to the selected engine. */

const { TARGET_LANGS } = require('../presets');
const openai = require('./openai');
const { AcpEngine } = require('./acp');

const MIME = 'image/png';
const acpEngine = new AcpEngine();

function targetName(id) {
  const lang = TARGET_LANGS.find((l) => l.id === id);
  return lang ? lang.name : String(id || '简体中文');
}

function systemPrompt(target) {
  return '你是一名专业翻译。用户会提供一段文本或一张包含文字的截图，请把它翻译成' + target + '。只输出译文，保持原有的换行与排版，不要添加任何解释。';
}

function buildTextMessages(target, text) {
  return [
    { role: 'system', content: systemPrompt(target) },
    { role: 'user', content: '请把下面的文本翻译成' + target + '。只输出译文，保持原有的换行与排版，不要添加任何解释。\n\n' + text },
  ];
}

function buildImageMessages(target, url) {
  return [
    { role: 'system', content: systemPrompt(target) },
    {
      role: 'user',
      content: [
        { type: 'text', text: '请识别图片中的全部文字，并把它们翻译成' + target + '。只输出译文，按原文的行数逐行输出，不要添加任何解释。' },
        { type: 'image_url', image_url: { url } },
      ],
    },
  ];
}

function needsApiKey(baseUrl) {
  return !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(String(baseUrl || ''));
}

/**
 * @param {object} options
 * @param {string} options.text          OCR text (may be empty when image mode is used)
 * @param {string} options.imagePath     PNG file of the capture
 * @param {object} options.config        full app config
 * @param {(path: string) => Promise<string>} options.prepareImage  returns base64 PNG for API upload
 */
async function translate(options) {
  const { text, imagePath, config, prepareImage } = options;
  const started = Date.now();
  const target = targetName(config.translate.targetLang);
  const wantImage = Boolean(config.translate.sendImage);

  if (config.translate.engine === 'acp') {
    const result = await acpEngine.translate({
      text,
      imagePath,
      wantImage,
      target,
      config: config.acp,
      timeoutMs: Math.max(10, Number(config.acp.timeoutSec) || 180) * 1000,
      prepareImage,
    });
    return Object.assign({ engine: 'acp' }, result, { ms: Date.now() - started });
  }

  const cfg = config.openai;
  if (!cfg.baseUrl || !cfg.model) throw new Error('请先在「翻译引擎」页面填写接口地址和模型');
  if (!cfg.apiKey && needsApiKey(cfg.baseUrl)) throw new Error('请先在「翻译引擎」页面填写 API Key');
  const timeoutMs = Math.max(5, Number(config.translate.timeoutSec) || 90) * 1000;

  if (wantImage && cfg.supportsImage) {
    const base64 = await prepareImage(imagePath);
    const result = await openai.chatCompletion({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      temperature: cfg.temperature,
      messages: buildImageMessages(target, openai.dataUrl(MIME, base64)),
      timeoutMs,
    });
    return { engine: 'openai', text: result.text, mode: 'image', note: null, usage: result.usage, ms: Date.now() - started };
  }

  if (!text) throw new Error('OCR 未识别到文字' + (wantImage ? '，且当前模型未标记为支持图片输入' : '，且未开启图片直传'));
  const result = await openai.chatCompletion({
    baseUrl: cfg.baseUrl,
    apiKey: cfg.apiKey,
    model: cfg.model,
    temperature: cfg.temperature,
    messages: buildTextMessages(target, text),
    timeoutMs,
  });
  return {
    engine: 'openai',
    text: result.text,
    mode: 'text',
    note: wantImage ? '当前模型未标记为支持图片输入，已改用 OCR 文本' : null,
    usage: result.usage,
    ms: Date.now() - started,
  };
}

async function testEngine(kind, config) {
  if (kind === 'acp') return acpEngine.test(config.acp);
  const cfg = config.openai;
  if (!cfg.baseUrl) throw new Error('请先填写接口地址');
  if (!cfg.apiKey && needsApiKey(cfg.baseUrl)) throw new Error('请先填写 API Key');
  const started = Date.now();
  const models = await openai.listModels({ baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, timeoutMs: 20000 });
  return { ok: true, latencyMs: Date.now() - started, models };
}

async function disposeEngines() {
  await acpEngine.dispose();
}

module.exports = { translate, testEngine, disposeEngines, targetName, needsApiKey };
