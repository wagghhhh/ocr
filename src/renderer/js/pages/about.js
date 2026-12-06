(function () {
  'use strict';
  const SW = window.SW;
  const { h, icon } = SW;

  const FEATURES = [
    { icon: 'crop', title: '快捷键截屏', text: '按下全局快捷键进入截屏模式，拖动鼠标松开后立即保存 PNG。' },
    { icon: 'scan', title: 'Windows 原生 OCR', text: '调用 Windows.Media.Ocr 识别截图中的文字，再交给翻译接口。' },
    { icon: 'image', title: '图片直传', text: '开启后把截图直接发给支持图片输入的翻译接口，不支持时自动回退到 OCR 文本。' },
    { icon: 'terminal', title: '大模型与 ACP', text: '翻译后端可以是 OpenAI 兼容接口，也可以通过 ACP 接入 DSH、Codex 等 Harness。' },
  ];

  SW.pages.about = {
    render(ctx) {
      const snap = ctx.snapshot;
      const features = h('div', { class: 'feature-list' });
      for (const f of FEATURES) {
        features.append(h('div', { class: 'feature' },
          h('span', { class: 'feature-icon' }, icon(f.icon, 16)),
          h('div', null, h('div', { class: 'feature-title', text: f.title }), h('div', { class: 'feature-text', text: f.text }))));
      }
      const kv = h('dl', { class: 'kv' });
      const row = (label, value, mono) => {
        kv.append(h('dt', { text: label }), h('dd', { class: mono ? 'mono' : null, text: value }));
      };
      row('版本', 'ScreenWord ' + snap.version);
      row('运行环境', 'Electron ' + snap.electron + ' · Windows ' + snap.system.release + ' · 缩放 ' + Math.round(snap.system.scaleFactor * 100) + '%');
      row('用户数据', snap.paths.userData, true);
      row('临时目录', snap.paths.tempDir, true);

      return h('div', { class: 'pane-body' },
        h('h2', { class: 'section-title', text: '功能' }),
        features,
        h('h2', { class: 'section-title', text: '环境' }),
        kv,
        h('h2', { class: 'section-title', text: '界面约定' }),
        h('div', { class: 'feature-list' },
          h('div', { class: 'feature' },
            h('span', { class: 'feature-icon' }, icon('link', 16)),
            h('div', null,
              h('div', { class: 'feature-title', text: '互不遮挡' }),
              h('div', { class: 'feature-text', text: '主页面固定在左栏，子页面在右栏切换，两者并排显示；不使用浮层弹窗。' }))),
          h('div', { class: 'feature' },
            h('span', { class: 'feature-icon' }, icon('palette', 16)),
            h('div', null,
              h('div', { class: 'feature-title', text: '本机字体' }),
              h('div', { class: 'feature-text', text: '界面文字全部使用本机 Windows 字体，可在「外观」页切换。' })))));
    },
  };
})();
