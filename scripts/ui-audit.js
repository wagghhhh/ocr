'use strict';

/**
 * UI audit: drives the real app window through every sub-page at two window
 * sizes, saves a screenshot of each and measures the layout in the renderer.
 *
 *   set SCREENWORD_AUDIT=<absolute path of this file>
 *   set SCREENWORD_USER_DATA=<scratch dir>
 *   electron .
 *
 * Exit code 0 = every check passed, 2 = at least one check failed.
 */

const fs = require('node:fs');
const path = require('node:path');

const SIZES = [
  { name: 'default', width: 1240, height: 800 },
  { name: 'min', width: 1080, height: 700 },
];
const PAGES = ['history', 'engine', 'acp', 'capture', 'appearance', 'about'];

/* Runs inside the renderer; must not close over anything from Node. */
function auditDom(pageId) {
  const round = (v) => Math.round(v * 100) / 100;
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { x: round(r.left), y: round(r.top), w: round(r.width), h: round(r.height), right: round(r.right), bottom: round(r.bottom) };
  };
  const out = { page: pageId, checks: [], rects: {} };
  const check = (name, pass, detail) => out.checks.push({ name, pass: Boolean(pass), detail: detail === undefined ? null : detail });
  const home = document.getElementById('home');
  const side = document.getElementById('side');
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const dpr = window.devicePixelRatio || 1;
  const hr = rect(home);
  const sr = rect(side);
  out.rects.home = hr;
  out.rects.side = sr;
  out.rects.viewport = { w: vw, h: vh, dpr };

  // 1. The main page and the sub-page pane never overlap.
  const overlap = !(hr.right <= sr.x || sr.right <= hr.x || hr.bottom <= sr.y || sr.bottom <= hr.y);
  check('主页面与子页面不重叠', !overlap, { home: hr, side: sr });
  check('两栏顶边与高度一致', Math.abs(hr.y - sr.y) < 0.5 && Math.abs(hr.h - sr.h) < 0.5, { homeY: hr.y, sideY: sr.y, homeH: hr.h, sideH: sr.h });
  check('两栏完整位于窗口内', hr.x >= 0 && sr.right <= vw + 0.01 && hr.bottom <= vh + 0.01 && sr.bottom <= vh + 0.01, { vw, vh });
  check('主页面在左、子页面在右', hr.x < sr.x, null);

  // 2. Title bar and window controls align with the panes.
  const brand = rect(document.querySelector('.brand'));
  const controls = rect(document.querySelector('.window-controls'));
  check('标题栏左缘与主页面左缘对齐', Math.abs(brand.x - hr.x) < 0.5, { brandX: brand.x, homeX: hr.x });
  check('窗口按钮右缘与子页面右缘对齐', Math.abs(controls.right - sr.right) < 0.5, { controlsRight: controls.right, sideRight: sr.right });

  // 3. Tabs: equal size, one row, thumb under the active tab.
  const tabs = [...document.querySelectorAll('.tab')].map(rect);
  check('子页面标签等宽等高同一行', tabs.every((t) => Math.abs(t.w - tabs[0].w) < 0.5 && Math.abs(t.h - tabs[0].h) < 0.5 && Math.abs(t.y - tabs[0].y) < 0.5), tabs);
  const active = document.querySelector('.tab[aria-selected="true"]');
  const thumb = document.querySelector('.tabs-thumb');
  if (active && thumb) {
    const ar = rect(active);
    const tr = rect(thumb);
    check('标签滑块与选中标签重合', Math.abs(ar.x - tr.x) < 1 && Math.abs(ar.w - tr.w) < 1 && Math.abs(ar.y - tr.y) < 1, { tab: ar, thumb: tr });
  }

  // 4. Form alignment on the current sub-page.
  const fields = [...document.querySelectorAll('#subpage .field')];
  if (fields.length) {
    const labels = fields.map((f) => f.querySelector('.field-label')).filter(Boolean).map(rect);
    const mains = fields.map((f) => f.querySelector('.field-main')).filter(Boolean).map(rect);
    check('表单标签左缘一致', labels.every((l) => Math.abs(l.x - labels[0].x) < 0.5), labels.map((l) => l.x));
    check('表单控件左缘一致', mains.every((m) => Math.abs(m.x - mains[0].x) < 0.5), mains.map((m) => m.x));
    check('整页控件宽度一致', mains.every((m) => Math.abs(m.w - mains[0].w) < 0.5), mains.map((m) => m.w));
    check('表单控件右缘一致', mains.every((m) => Math.abs(m.right - mains[0].right) < 0.5), mains.map((m) => m.right));
    const deltas = fields.map((f) => {
      const label = f.querySelector('.field-label');
      const control = f.querySelector('.field-control');
      if (!label || !control) return 0;
      const a = label.getBoundingClientRect();
      const cs = getComputedStyle(label);
      const textCenter = a.top + parseFloat(cs.paddingTop) + parseFloat(cs.lineHeight) / 2;
      const b = control.getBoundingClientRect();
      return Math.abs(textCenter - (b.top + b.height / 2));
    });
    check('标签文字与控件文字垂直居中对齐', Math.max(...deltas) < 1, { maxDelta: round(Math.max(...deltas)) });
  }

  // 4b. Nothing is clipped: trailing actions stay inside their cell, button labels fit inside their buttons.
  const escaped = [];
  for (const trail of document.querySelectorAll('#subpage .field-trail')) {
    const t = trail.getBoundingClientRect();
    for (const child of trail.children) {
      const c = child.getBoundingClientRect();
      if (c.left < t.left - 0.5 || c.right > t.right + 0.5) escaped.push({ cls: String(child.className), cell: [round(t.left), round(t.right)], child: [round(c.left), round(c.right)] });
    }
  }
  check('尾随按钮完整位于所属单元格内', escaped.length === 0, escaped);
  const clippedButtons = [...document.querySelectorAll('.btn, .tab, .segmented button, .switch, .capture-btn, .badge, .status-pill, .history-item, .picker, .picker-option')]
    .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
    .map((el) => ({ cls: String(el.className), text: (el.textContent || '').trim().slice(0, 20), scroll: [el.scrollWidth, el.scrollHeight], client: [el.clientWidth, el.clientHeight] }));
  check('按钮与标签文字没有被自身边框裁切', clippedButtons.length === 0, clippedButtons);

  // 5. Control heights.
  const controls36 = [...document.querySelectorAll('#subpage .input, #subpage .select, #subpage .btn:not(.btn-sm), #subpage .hotkey')].map(rect);
  if (controls36.length) check('输入框、下拉框与按钮高度统一为 36px', controls36.every((c) => Math.abs(c.h - 36) < 0.5), [...new Set(controls36.map((c) => c.h))]);

  // 6. Home page: side-by-side cards are equal, stacked result cards share both edges.
  const rows = ['.capture-actions', '.quick-row'].map((sel) => [...document.querySelectorAll('#home ' + sel + ' > ' + (sel === '.quick-row' ? '.quick-item' : '*'))].map(rect)).filter((g) => g.length > 1);
  const rowsOk = rows.every((g) => g.every((c) => Math.abs(c.w - g[0].w) < 0.5 && Math.abs(c.y - g[0].y) < 0.5 && Math.abs(c.h - g[0].h) < 0.5));
  const stack = [...document.querySelectorAll('#home .result > .preview, #home .result > .text-card')].map(rect);
  const stackOk = stack.every((c) => Math.abs(c.x - stack[0].x) < 0.5 && Math.abs(c.right - stack[0].right) < 0.5);
  check('主页面并排卡片等宽等高', rowsOk, rows);
  if (stack.length) check('结果区卡片左右边缘一致', stackOk, stack.map((c) => [c.x, c.right]));

  // 7. No horizontal overflow.
  for (const [name, el] of [['主页面', home.querySelector('.pane-body')], ['子页面', document.querySelector('#subpage .pane-body')]]) {
    if (!el) continue;
    check(name + '无横向溢出', el.scrollWidth <= el.clientWidth + 1, { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
  }

  // 7b. No popup-style layer at all: no native select, no element with a title tooltip, no fixed overlay inside the app.
  const popups = [...document.querySelectorAll('select, datalist, [title], dialog, [popover]')].map((el) => String(el.className || el.tagName));
  check('页面内没有下拉弹层、悬停提示或对话框', popups.length === 0, popups);

  // 8. No floating layer crosses both panes.
  const floaters = [...document.querySelectorAll('body *')]
    .filter((el) => {
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'absolute') return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const inHome = r.left < hr.right - 1 && r.right > hr.left + 1 && r.top < hr.bottom && r.bottom > hr.top;
      const inSide = r.left < sr.right - 1 && r.right > sr.left + 1 && r.top < sr.bottom && r.bottom > sr.top;
      return inHome && inSide;
    })
    .map((el) => String(el.className || el.tagName));
  check('没有跨越两栏的浮动层', floaters.length === 0, floaters);

  // 9. Boxes sit on whole device pixels. Text-sized buttons are checked on their leading edges.
  const offGrid = [];
  const edgeOff = (el, edges) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dev = Math.max(...edges.map((k) => Math.abs(r[k] * dpr - Math.round(r[k] * dpr))));
    if (dev > 0.02) offGrid.push({ cls: String(el.className), left: round(r.left), top: round(r.top), right: round(r.right), bottom: round(r.bottom), dev: round(dev) });
  };
  for (const el of document.querySelectorAll('.glass, .capture-btn, .quick-item, .input, .picker, .picker-option, .switch, .hotkey, .text-card, .preview, .history-item, .empty, .browser, .field-trail > .btn, .tabs-track, .tabs-thumb, .segmented, .segmented button')) edgeOff(el, ['left', 'top', 'right', 'bottom']);
  for (const el of document.querySelectorAll('.btn, .history-open, .wc')) edgeOff(el, ['left', 'top']);
  check('可见控件边缘落在整数设备像素上', offGrid.length === 0, offGrid.slice(0, 8));

  // 10. Every sub-page really renders its content, and no text is cut by a rounded corner
  //     (checked at the top of the scroll area and scrolled to the very end).
  const subBody = document.querySelector('#subpage .pane-body');
  check('子页面已渲染内容', Boolean(subBody && subBody.children.length > 0 && subBody.textContent.trim().length > 0), { page: pageId, children: subBody ? subBody.children.length : 0 });
  const radius = parseFloat(getComputedStyle(home).borderTopLeftRadius) || 0;
  const cutByCorner = (pr, r) => {
    const corners = [
      [pr.left, pr.top, pr.left + radius, pr.top + radius],
      [pr.right - radius, pr.top, pr.right - radius, pr.top + radius],
      [pr.left, pr.bottom - radius, pr.left + radius, pr.bottom - radius],
      [pr.right - radius, pr.bottom - radius, pr.right - radius, pr.bottom - radius],
    ];
    for (const [x0, y0, cx, cy] of corners) {
      const ix0 = Math.max(r.left, x0);
      const iy0 = Math.max(r.top, y0);
      const ix1 = Math.min(r.right, x0 + radius);
      const iy1 = Math.min(r.bottom, y0 + radius);
      if (ix1 <= ix0 || iy1 <= iy0) continue;
      const px = Math.abs(ix0 - cx) > Math.abs(ix1 - cx) ? ix0 : ix1;
      const py = Math.abs(iy0 - cy) > Math.abs(iy1 - cy) ? iy0 : iy1;
      if (Math.hypot(px - cx, py - cy) > radius + 0.5) return true;
    }
    return false;
  };
  const textRects = (pane) => {
    const list = [];
    for (const el of pane.querySelectorAll('*')) {
      if (el.children.length) continue;
      const text = (el.textContent || '').trim();
      if (!text) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0) list.push({ el, r, text });
    }
    return list;
  };
  const clipped = [];
  const panes = [[home, home.querySelector('.pane-body')], [side, subBody]].filter((p) => p[1]);
  for (const [pane, body] of panes) {
    const pr = pane.getBoundingClientRect();
    const before = body.scrollTop;
    for (const pos of [0, body.scrollHeight]) {
      body.scrollTop = pos;
      for (const t of textRects(pane)) {
        if (t.r.bottom > pr.bottom + 0.5 || t.r.top < pr.top - 0.5) continue;
        if (cutByCorner(pr, t.r)) clipped.push({ text: t.text.slice(0, 24), cls: String(t.el.className), rect: [round(t.r.left), round(t.r.top), round(t.r.right), round(t.r.bottom)], scrollTop: body.scrollTop });
      }
    }
    body.scrollTop = before;
  }
  check('圆角没有切到文字', clipped.length === 0, clipped.slice(0, 6));

  // 11. Fonts: local Windows fonts only, no web fonts.
  let fontFaces = 0;
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) if (rule.type === CSSRule.FONT_FACE_RULE) fontFaces += 1;
    } catch (err) {
      /* cross-origin sheet */
    }
  }
  check('未加载任何 @font-face 字体', fontFaces === 0 && document.fonts.size === 0, { fontFaces, documentFonts: document.fonts.size });
  const family = getComputedStyle(document.body).fontFamily;
  check('界面字体来自本机 Windows 字体', /Segoe UI|Microsoft YaHei|SimSun|DengXian|KaiTi/.test(family), family);
  return out;
}

module.exports = async function runAudit({ app, mainWindow, send, snapshot, configStore, history, applyConfig }) {
  const root = app.getAppPath();
  const wc = mainWindow.webContents;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (fn, ...args) => wc.executeJavaScript('(' + fn.toString() + ')(' + args.map((a) => JSON.stringify(a)).join(',') + ')', true);
  const dpr = await run(() => window.devicePixelRatio);
  const outDir = path.join(root, '.tmp', 'audit', 'dpr-' + dpr.toFixed(2));
  fs.mkdirSync(outDir, { recursive: true });

  console.log('AUDIT start dpr=' + dpr);
  wc.on('console-message', (...args) => {
    const first = args[0];
    const text = first && typeof first === 'object' && 'message' in first ? first.level + ' ' + first.message : args[1] + ' ' + args[2];
    console.log('RENDERER ' + text);
  });
  wc.on('preload-error', (event, preloadPath, error) => console.log('RENDERER preload-error ' + preloadPath + ' ' + error.message));
  // Measurements must not depend on running transitions.
  await run(() => { document.getElementById('app').dataset.motion = 'reduced'; });

  for (let i = 0; i < 40 && !(snapshot().fonts || []).length; i += 1) await sleep(250);
  await sleep(800);
  console.log('AUDIT fonts=' + (snapshot().fonts || []).length + ' ocrLanguages=' + (snapshot().ocrLanguages || []).length);

  const sample = path.join(root, '.tmp', 'ocr-sample.png');
  const longText = Array.from({ length: 24 }, (_, i) => '第 ' + (i + 1) + ' 行：这是一段用来测试长文本排版与滚动的内容，The quick brown fox jumps over the lazy dog.').join('\n');
  const baseJob = (patch) => Object.assign({
    id: 'audit-job',
    createdAt: Date.now(),
    status: 'done',
    imagePath: fs.existsSync(sample) ? sample : null,
    rect: { x: 0, y: 0, w: 900, h: 320 },
    ocrText: 'Hello ScreenWord\nWindows OCR test 12345\n你好，世界',
    ocrLanguage: 'zh-Hans-CN',
    translatedText: '你好 ScreenWord\nWindows OCR 测试 12345\n你好，世界',
    engine: 'openai',
    inputMode: 'text',
    note: null,
    error: null,
    timings: { ocr: 96, translate: 640, total: 760 },
  }, patch || {});

  const report = { generatedAt: new Date().toISOString(), dpr, runs: [] };
  const openPage = (id) => run((pageId) => document.querySelector('.tab[data-id="' + pageId + '"]').click(), id);
  async function measure(label) {
    await sleep(380);
    const result = await run(auditDom, label);
    const file = label + '.png';
    fs.writeFileSync(path.join(outDir, file), (await wc.capturePage()).toPNG());
    report.runs.push(Object.assign({ screenshot: file }, result));
  }

  // A. every sub-page at two window sizes, with a finished job on the home page
  send('job', baseJob());
  for (const size of SIZES) {
    mainWindow.setSize(size.width, size.height);
    await sleep(700);
    for (const page of PAGES) {
      await openPage(page);
      await measure(size.name + '-' + page);
    }
  }
  mainWindow.setSize(SIZES[0].width, SIZES[0].height);
  await sleep(600);

  // B. home page states: empty, loading, error, saved, long text, language picker open
  await openPage('history');
  send('job-clear');
  await measure('home-empty');
  send('job', baseJob({ status: 'translate', translatedText: '' }));
  await measure('home-loading');
  send('job', baseJob({ status: 'error', translatedText: '', ocrText: longText, error: '翻译接口返回 HTTP 401：' + longText.slice(0, 140) }));
  await measure('home-error');
  send('job', baseJob({ status: 'saved', translatedText: '', ocrText: '', engine: null, inputMode: null }));
  await measure('home-saved');
  send('job', baseJob({ ocrText: longText, translatedText: longText }));
  await measure('home-long');
  await run(() => document.querySelector('#home .quick-item .picker').click());
  await measure('home-lang-picker');
  await run(() => document.querySelector('#home .quick-item .picker').click());

  // C. history list with long entries
  for (let i = 0; i < 8; i += 1) history.add(baseJob({ id: 'audit-history-' + i, createdAt: Date.now() - i * 60000, ocrText: longText, translatedText: longText }));
  send('state', snapshot());
  await openPage('history');
  await measure('history-list');
  history.clear();
  send('state', snapshot());

  // D. capture page: inline folder browser and an open picker
  await openPage('capture');
  await run(() => document.querySelector('#subpage .field-trail .btn').click());
  await sleep(1000);
  await measure('capture-browser');
  await run(() => document.querySelector('#subpage .picker').click());
  await measure('capture-picker');

  // E. engine page with an open picker
  await openPage('engine');
  await run(() => document.querySelector('#subpage .picker').click());
  await measure('engine-picker');
  await run(() => document.querySelector('#subpage .combo-toggle').click());
  await measure('engine-model-list');

  // F. dark theme
  configStore.update({ ui: { theme: 'dark' } });
  applyConfig();
  await sleep(700);
  send('job', baseJob());
  await openPage('engine');
  await measure('dark-engine');
  await openPage('history');
  await measure('dark-history');
  configStore.update({ ui: { theme: 'light' } });
  applyConfig();
  await sleep(500);

  // G. maximized window
  mainWindow.maximize();
  await sleep(900);
  await openPage('engine');
  await measure('maximized-engine');
  await openPage('acp');
  await measure('maximized-acp');
  mainWindow.unmaximize();
  await sleep(600);

  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  const failures = report.runs.flatMap((r) => r.checks.filter((c) => !c.pass).map((c) => r.page + ': ' + c.name + ' ' + JSON.stringify(c.detail)));
  const total = report.runs.reduce((n, r) => n + r.checks.length, 0);
  console.log('AUDIT dpr=' + dpr + ' runs=' + report.runs.length + ' checks=' + total + ' failed=' + failures.length);
  for (const failure of failures) console.log('AUDIT FAIL ' + failure);
  app.exit(failures.length ? 2 : 0);
};
