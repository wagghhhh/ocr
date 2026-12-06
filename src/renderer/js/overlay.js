(function () {
  'use strict';

  const stage = document.getElementById('stage');
  const frame = document.getElementById('frame');
  const selection = document.getElementById('selection');
  const badge = document.getElementById('size-badge');
  const hint = document.getElementById('hint');
  const hintText = document.getElementById('hint-text');

  let info = null;
  let drag = null;

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  function rectFrom(a, b) {
    const x0 = clamp(Math.round(Math.min(a.x, b.x)), 0, stage.clientWidth);
    const y0 = clamp(Math.round(Math.min(a.y, b.y)), 0, stage.clientHeight);
    const x1 = clamp(Math.round(Math.max(a.x, b.x)), 0, stage.clientWidth);
    const y1 = clamp(Math.round(Math.max(a.y, b.y)), 0, stage.clientHeight);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function draw(rect) {
    selection.hidden = false;
    selection.style.left = rect.x + 'px';
    selection.style.top = rect.y + 'px';
    selection.style.width = rect.w + 'px';
    selection.style.height = rect.h + 'px';

    const scaleX = info.imageWidth / stage.clientWidth;
    const scaleY = info.imageHeight / stage.clientHeight;
    badge.textContent = Math.round(rect.w * scaleX) + ' × ' + Math.round(rect.h * scaleY);
    badge.hidden = false;
    const below = rect.y + rect.h + 8;
    const fits = below + 28 <= stage.clientHeight;
    badge.style.left = clamp(rect.x, 4, stage.clientWidth - badge.offsetWidth - 4) + 'px';
    badge.style.top = (fits ? below : Math.max(4, rect.y - 32)) + 'px';
  }

  function cancel() {
    drag = null;
    window.sw.capture.cancel();
  }

  stage.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || !info) return;
    event.preventDefault();
    const point = { x: event.clientX, y: event.clientY };
    drag = { start: point };
    hint.hidden = true;
    draw(rectFrom(point, point));
  });

  window.addEventListener('mousemove', (event) => {
    if (!drag) return;
    draw(rectFrom(drag.start, { x: event.clientX, y: event.clientY }));
  });

  window.addEventListener('mouseup', (event) => {
    if (!drag || event.button !== 0) return;
    const rect = rectFrom(drag.start, { x: event.clientX, y: event.clientY });
    drag = null;
    if (rect.w < 2 || rect.h < 2) {
      cancel();
      return;
    }
    window.sw.capture.commit(rect);
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') cancel();
  });

  window.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    cancel();
  });

  window.sw.capture.onInit((payload) => {
    info = payload;
    frame.src = payload.imageUrl;
    hintText.textContent = payload.mode === 'save' ? '拖动鼠标选择区域，松开即保存' : '拖动鼠标选择区域，松开即识别并翻译';
  });
})();
