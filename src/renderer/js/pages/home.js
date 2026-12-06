(function () {
  'use strict';
  const SW = window.SW;
  const { h, icon } = SW;

  const STATUS = {
    ocr: { kind: 'busy', label: '识别中' },
    translate: { kind: 'busy', label: '翻译中' },
    done: { kind: 'done', label: '完成' },
    error: { kind: 'error', label: '失败' },
    saved: { kind: 'done', label: '已保存' },
  };

  function captureButton(primary, iconName, title, accelerator, onClick) {
    return h('button', { class: 'capture-btn' + (primary ? ' primary' : ''), type: 'button', onclick: onClick },
      h('span', { class: 'capture-icon' }, icon(iconName, 20)),
      h('span', { class: 'capture-text' },
        h('span', { class: 'capture-title', text: title }),
        h('span', { class: 'capture-key', text: accelerator || '未设置快捷键' })));
  }

  function skeleton() {
    return h('div', { class: 'skeleton' }, h('i'), h('i'), h('i'));
  }

  function textCard(title, tag, body, onCopy) {
    return h('section', { class: 'text-card' },
      h('div', { class: 'text-card-head' },
        h('span', { class: 'text-card-title', text: title }),
        tag ? h('span', { class: 'text-card-tag', text: tag }) : null,
        SW.iconButton('copy', '复制', onCopy)),
      body);
  }

  function resultView(job, ctx) {
    const status = STATUS[job.status] || { kind: 'idle', label: String(job.status) };
    const meta = [SW.fmtTime(job.createdAt), job.rect ? job.rect.w + ' × ' + job.rect.h + ' px' : ''].filter(Boolean).join('  ·  ');
    const busyOcr = job.status === 'ocr';
    const busyTranslate = job.status === 'translate';
    const copy = (text) => () => {
      window.sw.copyText(text);
      ctx.setStatus('ok', '已复制到剪贴板', 2000);
    };

    const children = [
      h('div', { class: 'result-head' },
        h('span', { class: 'badge', dataset: { kind: status.kind }, text: status.label }),
        h('span', { class: 'result-meta', text: meta })),
    ];
    if (job.imagePath) {
      children.push(h('div', { class: 'preview' }, h('img', { src: SW.fileUrl(job.imagePath), alt: '截图预览' })));
    }
    if (job.status === 'saved') {
      children.push(h('p', { class: 'notice', text: '截图已保存：' + job.imagePath }));
    } else {
      const ocrBody = busyOcr
        ? skeleton()
        : h('div', { class: 'text-block', dataset: { empty: job.ocrError ? 'OCR 失败：' + job.ocrError : '未识别到文字' }, text: job.ocrText || '' });
      const translatedBody = busyTranslate
        ? skeleton()
        : h('div', { class: 'text-block', dataset: { empty: job.error ? '翻译失败' : '' }, text: job.translatedText || '' });
      children.push(textCard('原文 · OCR', job.ocrLanguage || '', ocrBody, copy(job.ocrText || '')));
      children.push(textCard('译文', job.inputMode === 'image' ? '图片直传' : job.inputMode === 'text' ? 'OCR 文本' : '', translatedBody, copy(job.translatedText || '')));
      if (job.note) children.push(h('p', { class: 'notice', text: job.note }));
      if (job.error) children.push(h('p', { class: 'notice error', text: job.error }));
    }
    children.push(h('div', { class: 'actions' },
      job.status === 'saved' ? null : h('button', {
        class: 'btn',
        type: 'button',
        disabled: busyOcr || busyTranslate,
        onclick: () => window.sw.history.retry(job.id).catch((err) => ctx.setStatus('error', err.message, 6000)),
      }, icon('refresh', 16), '重新翻译'),
      job.imagePath ? h('button', { class: 'btn', type: 'button', onclick: () => window.sw.reveal(job.imagePath) }, icon('folder', 16), '打开所在文件夹') : null));
    return h('div', { class: 'result' }, children);
  }

  SW.renderHome = function renderHome(ctx) {
    const cfg = ctx.snapshot.config;
    const langs = ctx.snapshot.presets.langs.map((l) => ({ id: l.id, label: l.name }));
    const langPicker = SW.picker({
      options: langs,
      value: cfg.translate.targetLang,
      ariaLabel: '目标语言',
      onChange: (id) => ctx.save({ translate: { targetLang: id } }),
    });
    const imageSwitch = SW.switchControl(cfg.translate.sendImage, (value) => ctx.save({ translate: { sendImage: value } }), '图片直传');
    const quickRow = h('div', { class: 'quick-row' },
      h('div', { class: 'quick-item' }, h('span', { text: '翻译成' }), langPicker.el),
      h('div', { class: 'quick-item' }, h('span', { text: '图片直传' }), imageSwitch));
    langPicker.mount(quickRow, 'quick-lang');
    return [
      h('header', { class: 'pane-header' },
        h('h1', { class: 'pane-title', text: '主页面' }),
        h('span', { class: 'pane-caption', text: '截图 → OCR → 翻译' })),
      h('div', { class: 'pane-body home-body' },
        h('div', { class: 'capture-actions' },
          captureButton(true, 'camera', '截图并翻译', cfg.capture.hotkey, () => window.sw.startCapture('translate')),
          captureButton(false, 'crop', '仅截图保存', cfg.capture.hotkeySaveOnly, () => window.sw.startCapture('save'))),
        quickRow,
        ctx.job
          ? resultView(ctx.job, ctx)
          : SW.emptyState('scan', '还没有截图', '按 ' + (cfg.capture.hotkey || '快捷键') + ' 或点击上方按钮开始')),
    ];
  };
})();
