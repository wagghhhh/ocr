(function () {
  'use strict';
  const SW = window.SW;
  const { h, icon } = SW;

  function item(entry, ctx) {
    const snippet = entry.translatedText || entry.ocrText || (entry.error ? '翻译失败：' + entry.error : '（无文字）');
    const tags = [
      entry.engine === 'acp' ? 'ACP' : entry.engine === 'openai' ? '接口' : '',
      entry.inputMode === 'image' ? '图片直传' : entry.inputMode === 'text' ? 'OCR 文本' : '',
    ].filter(Boolean).join(' · ');
    const open = h('button', { class: 'history-open', type: 'button', 'aria-label': '在主页面查看', 'data-hint': '在主页面查看', onclick: () => ctx.viewJob(entry) },
      h('span', { class: 'history-thumb' }, entry.imagePath ? h('img', { src: SW.fileUrl(entry.imagePath), alt: '' }) : icon('image', 18)),
      h('span', { class: 'history-main' },
        h('span', { class: 'history-text', text: snippet.replace(/\s+/g, ' ') }),
        h('span', { class: 'history-sub' },
          h('span', { text: SW.fmtTime(entry.createdAt) }),
          tags ? h('span', { text: tags }) : null)));
    return h('div', { class: 'history-item' }, open,
      h('div', { class: 'history-actions' },
        SW.iconButton('copy', '复制译文', () => {
          window.sw.copyText(entry.translatedText || entry.ocrText || '');
          ctx.setStatus('ok', '已复制到剪贴板', 2000);
        }),
        SW.iconButton('refresh', '重新翻译', () => window.sw.history.retry(entry.id).catch((err) => ctx.setStatus('error', err.message, 6000))),
        SW.iconButton('folder', '打开所在文件夹', () => window.sw.reveal(entry.imagePath)),
        SW.iconButton('trash', '删除', () => window.sw.history.remove(entry.id).then((list) => {
          ctx.snapshot.history = list;
          ctx.refresh();
        }))));
  }

  SW.pages.history = {
    render(ctx) {
      const items = ctx.snapshot.history || [];
      const body = h('div', { class: 'pane-body' });
      if (!items.length) {
        body.append(SW.emptyState('history', '还没有记录', '截图并翻译后，结果会出现在这里'));
        return body;
      }
      const list = h('div', { class: 'history' });
      for (const entry of items) list.append(item(entry, ctx));

      let armed = false;
      const clear = h('button', { class: 'btn btn-danger', type: 'button', text: '清空记录' });
      clear.addEventListener('click', () => {
        if (!armed) {
          armed = true;
          clear.textContent = '再点一次确认清空';
          setTimeout(() => {
            armed = false;
            clear.textContent = '清空记录';
          }, 3000);
          return;
        }
        window.sw.history.clear().then((list) => {
          ctx.snapshot.history = list || [];
          ctx.refresh();
        });
      });
      body.append(list, h('div', { class: 'form-footer' }, h('span', { class: 'form-status', text: '共 ' + items.length + ' 条' }), h('span', { class: 'actions-end' }, clear)));
      return body;
    },
  };
})();
