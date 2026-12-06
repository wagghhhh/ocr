(function () {
  'use strict';
  const SW = window.SW;
  const { h } = SW;

  SW.pages.appearance = {
    render(ctx) {
      const cfg = ctx.snapshot.config;
      const presets = ctx.snapshot.presets.fonts;
      const installed = ctx.snapshot.fonts || [];

      const theme = SW.segmented(
        [{ id: 'light', label: '浅色' }, { id: 'dark', label: '深色' }],
        cfg.ui.theme,
        (id) => {
          ctx.setDirty(false);
          ctx.save({ ui: { theme: id } });
        },
        96
      );

      const fontPicker = SW.picker({
        groups: [
          { label: '推荐', options: presets.map((p) => ({ id: p.id, label: p.name })) },
          { label: '本机已安装字体', options: installed.map((name) => ({ id: name, label: name })) },
        ],
        value: cfg.ui.font,
        ariaLabel: '界面字体',
        onChange: (id) => {
          ctx.setDirty(false);
          ctx.save({ ui: { font: id } });
        },
      });

      const reduce = SW.switchControl(cfg.ui.reduceMotion, (value) => {
        ctx.setDirty(false);
        ctx.save({ ui: { reduceMotion: value } });
      }, '减少动态效果');

      const stack = getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim();

      return h('div', { class: 'pane-body' },
        h('h2', { class: 'section-title', text: '主题' }),
        h('div', { class: 'form' },
          SW.field('外观', theme)),
        h('h2', { class: 'section-title', text: '字体' }),
        h('div', { class: 'form' },
          SW.field('界面字体', fontPicker, { text: '只使用本机已安装的 Windows 字体，不下载也不打包任何字体文件。当前字体栈：' + stack })),
        h('h2', { class: 'section-title', text: '动效' }),
        h('div', { class: 'form' },
          SW.field('减少动态效果', reduce, { text: '关闭壁纸的缓慢流动。' })));
    },
  };
})();
