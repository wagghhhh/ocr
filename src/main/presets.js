'use strict';

/** Target languages offered in the UI. The name is what the model is asked to translate into. */
const TARGET_LANGS = [
  { id: 'zh-Hans', name: '简体中文' },
  { id: 'zh-Hant', name: '繁體中文' },
  { id: 'en', name: 'English' },
  { id: 'ja', name: '日本語' },
  { id: 'ko', name: '한국어' },
  { id: 'fr', name: 'Français' },
  { id: 'de', name: 'Deutsch' },
  { id: 'es', name: 'Español' },
  { id: 'ru', name: 'Русский' },
];

/**
 * OpenAI-compatible chat-completions providers. Model names are defaults only:
 * the engine page can fetch the live model list from the provider.
 */
const OPENAI_PRESETS = [
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-v4-flash', supportsImage: false },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', supportsImage: true },
  { id: 'qwen', name: '通义千问 (DashScope)', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3-vl-plus', supportsImage: true },
  { id: 'zhipu', name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-5.3-flash', supportsImage: true },
  { id: 'moonshot', name: 'Moonshot (Kimi)', baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k3', supportsImage: true },
  { id: 'siliconflow', name: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-VL-7B-Instruct', supportsImage: true },
  { id: 'ollama', name: 'Ollama (本机)', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', supportsImage: false },
  { id: 'custom', name: '自定义', baseUrl: '', model: '', supportsImage: true },
];

/** ACP harnesses: a command that speaks Agent Client Protocol over stdio. */
const ACP_PRESETS = [
  { id: 'dsh', name: 'DeepSeek Harness (dsh)', command: 'dsh', args: '--profile acp' },
  { id: 'codex', name: 'Codex CLI', command: 'npx', args: '-y @zed-industries/codex-acp' },
  { id: 'claude', name: 'Claude Code', command: 'npx', args: '-y @zed-industries/claude-agent-acp' },
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini', args: '--experimental-acp' },
  { id: 'custom', name: '自定义', command: '', args: '' },
];

/** Interface font stacks. Every family is a Windows font; nothing is bundled. */
const FONT_PRESETS = [
  { id: 'default', name: '系统默认（Segoe UI Variable + 微软雅黑）', stack: '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", "SimSun", sans-serif' },
  { id: 'yahei', name: '微软雅黑', stack: '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif' },
  { id: 'segoe', name: 'Segoe UI', stack: '"Segoe UI", "Microsoft YaHei UI", sans-serif' },
  { id: 'dengxian', name: '等线', stack: '"DengXian", "Microsoft YaHei UI", sans-serif' },
  { id: 'simsun', name: '宋体', stack: 'SimSun, "Microsoft YaHei UI", serif' },
  { id: 'kaiti', name: '楷体', stack: 'KaiTi, "Microsoft YaHei UI", serif' },
];

const MONO_STACK = '"Cascadia Mono", Consolas, "Courier New", monospace';

/** Build a font stack for a locally installed family name. */
function fontStackFor(family) {
  const preset = FONT_PRESETS.find((p) => p.id === family);
  if (preset) return preset.stack;
  const safe = String(family || '').replace(/["\\]/g, '');
  return safe ? '"' + safe + '", "Microsoft YaHei UI", sans-serif' : FONT_PRESETS[0].stack;
}

module.exports = { TARGET_LANGS, OPENAI_PRESETS, ACP_PRESETS, FONT_PRESETS, MONO_STACK, fontStackFor };
