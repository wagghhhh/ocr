(function () {
  'use strict';
  const SW = window.SW;
  const { h, icon } = SW;

  SW.pages.engine = {
    render(ctx) {
      const cfg = ctx.snapshot.config;
      const form = {
        baseUrl: cfg.openai.baseUrl,
        apiKey: cfg.openai.apiKey,
        model: cfg.openai.model,
        supportsImage: cfg.openai.supportsImage,
        temperature: cfg.openai.temperature,
        targetLang: cfg.translate.targetLang,
        sendImage: cfg.translate.sendImage,
        timeoutSec: cfg.translate.timeoutSec,
      };
      const status = h('span', { class: 'form-status' });
      const setStatus = (kind, text) => {
        status.className = 'form-status' + (kind ? ' ' + kind : '');
        status.textContent = text;
      };
      const dirty = () => ctx.setDirty(true);
      const bind = (key, parse) => (event) => {
        // SW.input passes an input event; SW.picker and SW.combobox pass the value itself.
        const raw = event && event.target ? event.target.value : event;
        form[key] = parse ? parse(raw) : raw;
        dirty();
      };

      const engine = SW.segmented(
        [{ id: 'openai', label: 'OpenAI 兼容接口' }, { id: 'acp', label: 'ACP Harness' }],
        cfg.translate.engine,
        (id) => {
          ctx.setDirty(false);
          window.sw.updateConfig({ translate: { engine: id } });
        }
      );
      const preset = SW.picker({
        options: ctx.snapshot.presets.openai.map((p) => ({ id: p.id, label: p.name })),
        value: cfg.openai.preset,
        ariaLabel: '服务商预设',
        onChange: (id) => {
          ctx.setDirty(false);
          window.sw.applyPreset('openai', id);
        },
      });
      const baseUrl = SW.input({ value: form.baseUrl, placeholder: 'https://api.example.com/v1', oninput: bind('baseUrl') });
      const apiKey = SW.input({ type: 'password', value: form.apiKey, placeholder: 'sk-…', oninput: bind('apiKey') });
      const eye = SW.iconButton('eye', '显示 / 隐藏', () => {
        apiKey.type = apiKey.type === 'password' ? 'text' : 'password';
      });
      const model = SW.combobox({ value: form.model, placeholder: '模型名称', ariaLabel: '模型', onChange: bind('model') });
      const fetchModels = h('button', {
        class: 'btn',
        type: 'button',
        onclick: async () => {
          fetchModels.disabled = true;
          setStatus('', '正在获取模型…');
          try {
            const models = await window.sw.listModels({ baseUrl: form.baseUrl, apiKey: form.apiKey });
            model.setOptions(models);
            setStatus('ok', '已获取 ' + models.length + ' 个模型，在下方列表中选择');
          } catch (err) {
            setStatus('error', err.message);
          } finally {
            fetchModels.disabled = false;
          }
        },
      }, icon('search', 16), '获取模型');

      const tempValue = h('span', { class: 'range-value', text: Number(form.temperature).toFixed(1) });
      const temperature = h('input', {
        class: 'range',
        type: 'range',
        min: '0',
        max: '2',
        step: '0.1',
        value: String(form.temperature),
        'aria-label': '温度',
        oninput: (event) => {
          form.temperature = Number(event.target.value);
          tempValue.textContent = form.temperature.toFixed(1);
          dirty();
        },
      });
      const targetLang = SW.picker({
        options: ctx.snapshot.presets.langs.map((l) => ({ id: l.id, label: l.name })),
        value: form.targetLang,
        ariaLabel: '目标语言',
        onChange: bind('targetLang'),
      });
      const sendImage = SW.switchControl(form.sendImage, (value) => {
        form.sendImage = value;
        dirty();
      }, '图片直传');
      const timeout = SW.input({ type: 'number', min: '5', max: '600', step: '5', value: String(form.timeoutSec), style: { width: '96px', flex: 'none' }, oninput: bind('timeoutSec', Number) });

      const test = h('button', {
        class: 'btn',
        type: 'button',
        onclick: async () => {
          test.disabled = true;
          setStatus('', '正在测试连接…');
          try {
            const result = await window.sw.testEngine('openai', { openai: { baseUrl: form.baseUrl, apiKey: form.apiKey, model: form.model } });
            setStatus('ok', '连接成功 · ' + result.models.length + ' 个模型 · ' + result.latencyMs + ' ms');
          } catch (err) {
            setStatus('error', err.message);
          } finally {
            test.disabled = false;
          }
        },
      }, icon('plug', 16), '测试连接');
      const save = h('button', {
        class: 'btn btn-primary',
        type: 'button',
        onclick: async () => {
          if (!form.baseUrl || !form.model) {
            setStatus('error', '请先填写接口地址和模型');
            return;
          }
          ctx.setDirty(true);
          try {
            await ctx.save({
              openai: { baseUrl: form.baseUrl, apiKey: form.apiKey, model: form.model, supportsImage: form.supportsImage, temperature: form.temperature },
              translate: { targetLang: form.targetLang, sendImage: form.sendImage, timeoutSec: form.timeoutSec },
            });
            setStatus('ok', '已保存');
          } catch (err) {
            setStatus('error', err.message);
          } finally {
            ctx.setDirty(false);
          }
        },
      }, icon('save', 16), '保存');

      return h('div', { class: 'pane-body' },
        h('h2', { class: 'section-title', text: '翻译引擎' }),
        h('div', { class: 'form' },
          SW.field('当前引擎', engine, { text: 'ACP Harness 的配置在「ACP」页面。' })),
        h('h2', { class: 'section-title', text: '接口配置' }),
        h('div', { class: 'form' },
          SW.field('服务商预设', preset),
          SW.field('接口地址', baseUrl, { text: 'OpenAI 兼容的 /chat/completions 接口根地址。' }),
          SW.field('API Key', apiKey, null, eye),
          SW.field('模型', model, { text: '可手动填写，也可点「获取模型」后从下方展开的列表中选择。' }, fetchModels),
          SW.field('模型支持图片', SW.switchControl(form.supportsImage, (value) => {
            form.supportsImage = value;
            dirty();
          }, '模型支持图片输入'), { text: '开启后，「图片直传」才会把截图直接发给这个模型。' }),
          SW.field('温度', [temperature, tempValue])),
        h('h2', { class: 'section-title', text: '翻译选项' }),
        h('div', { class: 'form' },
          SW.field('目标语言', targetLang),
          SW.field('图片直传', sendImage, { text: '直接把截图发给支持图片输入的接口；不支持时自动改用 OCR 文本。' }),
          SW.field('超时', [timeout, h('span', { class: 'field-help', text: '秒' })])),
        h('div', { class: 'form-footer' }, test, save, status));
    },
  };
})();
