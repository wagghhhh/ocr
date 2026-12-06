(function () {
  'use strict';
  const SW = window.SW;
  const { h, icon } = SW;

  const SCALES = [
    { id: 'auto', label: '自动（按文字大小放大）' },
    { id: '1', label: '不放大（1×）' },
    { id: '2', label: '放大 2×' },
    { id: '3', label: '放大 3×' },
  ];

  function previewName(pattern) {
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date();
    const map = { yyyy: d.getFullYear(), MM: pad(d.getMonth() + 1), dd: pad(d.getDate()), HH: pad(d.getHours()), mm: pad(d.getMinutes()), ss: pad(d.getSeconds()), ms: pad(d.getMilliseconds(), 3) };
    return String(pattern || '').replace(/\{(\w+)\}/g, (m, key) => (key in map ? map[key] : m)) + '.png';
  }

  SW.pages.capture = {
    render(ctx) {
      const cfg = ctx.snapshot.config;
      const hotkeyStatus = ctx.snapshot.hotkeys || {};
      const form = {
        hotkey: cfg.capture.hotkey,
        hotkeySaveOnly: cfg.capture.hotkeySaveOnly,
        saveDir: cfg.capture.saveDir,
        fileNamePattern: cfg.capture.fileNamePattern,
        language: cfg.ocr.language,
        scale: cfg.ocr.scale,
        minimizeToTray: cfg.app.minimizeToTray,
      };
      const status = h('span', { class: 'form-status' });
      const setStatus = (kind, text) => {
        status.className = 'form-status' + (kind ? ' ' + kind : '');
        status.textContent = text;
      };
      const dirty = () => ctx.setDirty(true);

      const hotkey = SW.hotkeyInput(form.hotkey, (value) => {
        form.hotkey = value;
        dirty();
      });
      const hotkeySave = SW.hotkeyInput(form.hotkeySaveOnly, (value) => {
        form.hotkeySaveOnly = value;
        dirty();
      });
      const hotkeyNote = (id) => {
        const s = hotkeyStatus[id];
        return s && !s.ok && s.accelerator ? { kind: 'error', text: s.accelerator + ' ' + s.error } : null;
      };

      const dirInput = SW.input({ class: 'input input-mono', value: form.saveDir, readonly: true, 'aria-label': '保存目录' });
      const browserSlot = h('div');
      const browse = h('button', {
        class: 'btn',
        type: 'button',
        onclick: () => {
          if (browserSlot.firstChild) {
            browserSlot.replaceChildren();
            return;
          }
          const picker = SW.folderPicker(form.saveDir, (picked) => {
            form.saveDir = picked;
            dirInput.value = picked;
            browserSlot.replaceChildren();
            dirty();
          }, () => browserSlot.replaceChildren());
          browserSlot.replaceChildren(picker.el);
        },
      }, icon('folder', 16), '浏览…');
      const openDir = h('button', { class: 'btn', type: 'button', onclick: () => window.sw.openPath(form.saveDir) }, icon('external', 16), '打开');

      const pattern = SW.input({ value: form.fileNamePattern, oninput: (event) => {
        form.fileNamePattern = event.target.value;
        patternHelp.textContent = '示例：' + previewName(form.fileNamePattern);
        dirty();
      } });
      const patternHelp = h('p', { class: 'field-help', text: '示例：' + previewName(form.fileNamePattern) });

      const languages = [{ id: 'auto', label: '自动（按系统语言）' }].concat(
        (ctx.snapshot.ocrLanguages || []).map((l) => ({ id: l.tag, label: l.name + '（' + l.tag + '）' }))
      );
      const language = SW.picker({
        options: languages,
        value: form.language,
        ariaLabel: '识别语言',
        onChange: (id) => {
          form.language = id;
          dirty();
        },
      });
      const languageHelp = ctx.snapshot.ocrLanguages && ctx.snapshot.ocrLanguages.length
        ? { text: '本机已安装 ' + ctx.snapshot.ocrLanguages.length + ' 种 Windows OCR 语言。' }
        : { kind: 'error', text: '未检测到 Windows OCR 语言包，请在系统设置中安装。' };
      const scale = SW.picker({
        options: SCALES,
        value: form.scale,
        ariaLabel: '小字增强',
        onChange: (id) => {
          form.scale = id;
          dirty();
        },
      });
      const tray = SW.switchControl(form.minimizeToTray, (value) => {
        form.minimizeToTray = value;
        dirty();
      }, '关闭时最小化到托盘');

      const save = h('button', {
        class: 'btn btn-primary',
        type: 'button',
        onclick: async () => {
          if (form.hotkey && form.hotkey === form.hotkeySaveOnly) {
            setStatus('error', '两个快捷键不能相同');
            return;
          }
          ctx.setDirty(true);
          try {
            await ctx.save({
              capture: { hotkey: form.hotkey, hotkeySaveOnly: form.hotkeySaveOnly, saveDir: form.saveDir, fileNamePattern: form.fileNamePattern },
              ocr: { language: form.language, scale: form.scale },
              app: { minimizeToTray: form.minimizeToTray },
            });
            setStatus('ok', '已保存');
          } catch (err) {
            setStatus('error', err.message);
          } finally {
            ctx.setDirty(false);
          }
        },
      }, icon('save', 16), '保存');

      return h('div', { class: 'pane-body', dataset: { trail: 'wide' } },
        h('h2', { class: 'section-title', text: '快捷键' }),
        h('div', { class: 'form' },
          SW.field('截图并翻译', hotkey.el, hotkeyNote('translate') || { text: '点击后按下组合键录制，Backspace 清空。' }),
          SW.field('仅截图保存', hotkeySave.el, hotkeyNote('save'))),
        h('h2', { class: 'section-title', text: '保存' }),
        h('div', { class: 'form' },
          h('div', { class: 'field' },
            h('div', { class: 'field-label', text: '保存目录' }),
            h('div', { class: 'field-main' },
              h('div', { class: 'field-control' }, dirInput),
              browserSlot),
            h('div', { class: 'field-trail' }, browse, openDir)),
          h('div', { class: 'field' },
            h('div', { class: 'field-label', text: '文件名格式' }),
            h('div', { class: 'field-main' },
              h('div', { class: 'field-control' }, pattern),
              patternHelp,
              h('p', { class: 'field-help', text: '可用占位符：{yyyy} {MM} {dd} {HH} {mm} {ss} {ms}' })))),
        h('h2', { class: 'section-title', text: 'OCR' }),
        h('div', { class: 'form' },
          SW.field('识别语言', language, languageHelp),
          SW.field('小字增强', scale, { text: 'Windows OCR 对小字识别较差，放大后通常更准确。' })),
        h('h2', { class: 'section-title', text: '窗口' }),
        h('div', { class: 'form' },
          SW.field('关闭到托盘', tray, { text: '关闭按钮只隐藏窗口，可从托盘图标重新打开。' })),
        h('div', { class: 'form-footer' }, save, status));
    },
  };
})();
