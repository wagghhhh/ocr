(function () {
  'use strict';
  const SW = (window.SW = window.SW || {});
  // Sub-page registry; page scripts register themselves into it as they load.
  SW.pages = {};

  function append(el, children) {
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
    }
  }

  /** Tiny hyperscript helper: h('div', {class: 'x', onclick: fn}, child, ...) */
  SW.h = function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value === null || value === undefined || value === false) continue;
        if (key === 'class') el.className = value;
        else if (key === 'text') el.textContent = value;
        else if (key === 'html') el.innerHTML = value;
        else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
        else if (key === 'dataset') Object.assign(el.dataset, value);
        else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
        else if (value === true) el.setAttribute(key, '');
        else el.setAttribute(key, String(value));
      }
    }
    append(el, children);
    return el;
  };

  /** Build an SVG element from static, trusted markup. */
  SW.svg = function svg(markup, size) {
    const tpl = document.createElement('template');
    tpl.innerHTML = markup.trim();
    const node = tpl.content.firstElementChild;
    if (size) {
      node.setAttribute('width', size);
      node.setAttribute('height', size);
    }
    return node;
  };

  const pad = (n) => String(n).padStart(2, '0');
  SW.fmtTime = function fmtTime(ts) {
    const d = new Date(ts);
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  };

  /** Windows path -> file URL usable by <img>. */
  SW.fileUrl = function fileUrl(p) {
    return 'file:///' + String(p).replace(/\\/g, '/').split('/').map((seg, i) => (i === 1 ? seg : encodeURIComponent(seg))).join('/');
  };
})();
