(function () {
  'use strict';
  const SW = window.SW;
  const { h, icon } = SW;

  const PAGES = [
    { id: 'history', label: '历史' },
    { id: 'engine', label: '引擎' },
    { id: 'acp', label: 'ACP' },
    { id: 'capture', label: '截屏' },
    { id: 'appearance', label: '外观' },
    { id: 'about', label: '关于' },
  ];

  const state = {
    snapshot: null,
    page: 'history',
    job: null,
    dirty: false,
    statusTimer: null,
  };
  SW.state = state;

  const els = {
    app: document.getElementById('app'),
    home: document.getElementById('home'),
    tabs: document.getElementById('tabs'),
    subpage: document.getElementById('subpage'),
    pill: document.getElementById('status-pill'),
    statusText: document.getElementById('status-text'),
    max: document.getElementById('wc-max'),
  };

  // ---- status pill (lives in the title bar, never covers content) ----------
  function setStatus(kind, text, ttl) {
    if (state.statusTimer) clearTimeout(state.statusTimer);
    els.pill.dataset.kind = kind;
    els.statusText.textContent = text;
    const dpr = window.devicePixelRatio || 1;
    els.pill.style.width = (Math.ceil((els.pill.getBoundingClientRect().width * dpr) / 2) * 2) / dpr + 'px';
    if (ttl) {
      state.statusTimer = setTimeout(() => {
        els.pill.dataset.kind = 'idle';
        els.statusText.textContent = '就绪';
      }, ttl);
    }
  }

  // ---- theme + font ------------------------------------------------------
  function fontStack(family) {
    const presets = state.snapshot.presets.fonts;
    const preset = presets.find((p) => p.id === family);
    if (preset) return preset.stack;
    const safe = String(family || '').replace(/["\\]/g, '');
    return safe ? '"' + safe + '", "Microsoft YaHei UI", sans-serif' : presets[0].stack;
  }

  function applyAppearance() {
    const ui = state.snapshot.config.ui;
    els.app.dataset.theme = ui.theme;
    els.app.dataset.motion = ui.reduceMotion ? 'reduced' : 'normal';
    document.documentElement.style.setProperty('--font-ui', fontStack(ui.font));
  }

  // ---- hover hints: shown in the reserved title-bar slot, never as a tooltip over content ----
  const hintEl = document.querySelector('.brand-tag');
  const defaultHint = hintEl.textContent;
  let hintOwner = null;
  function setHint(owner) {
    if (owner === hintOwner) return;
    hintOwner = owner;
    hintEl.textContent = owner ? owner.getAttribute('data-hint') : defaultHint;
  }
  document.addEventListener('pointerover', (event) => {
    setHint(event.target.closest ? event.target.closest('[data-hint]') : null);
  });
  document.addEventListener('focusin', (event) => {
    setHint(event.target.closest ? event.target.closest('[data-hint]') : null);
  });
  document.addEventListener('focusout', () => setHint(null));

  // ---- scroll state: fade the bottom edge while more content is below --------
  function refreshScrollState() {
    for (const body of document.querySelectorAll('.pane-body')) {
      body.dataset.more = String(body.scrollHeight - body.clientHeight - body.scrollTop > 1);
    }
  }
  document.addEventListener('scroll', (event) => {
    if (event.target && event.target.classList && event.target.classList.contains('pane-body')) refreshScrollState();
  }, true);

  // ---- tabs ---------------------------------------------------------------
  function buildTabs() {
    const thumb = h('div', { class: 'tabs-thumb' });
    els.tabs.replaceChildren(h('div', { class: 'tabs-track' }), thumb);
    for (const page of PAGES) {
      els.tabs.append(
        h('button', {
          class: 'tab',
          type: 'button',
          role: 'tab',
          'aria-selected': String(page.id === state.page),
          dataset: { id: page.id },
          text: page.label,
          onclick: () => showPage(page.id),
        })
      );
    }
    els.thumb = thumb;
  }

  function updateThumb() {
    const active = els.tabs.querySelector('.tab[aria-selected="true"]');
    if (!active || !els.thumb) return;
    const dpr = window.devicePixelRatio || 1;
    const snap = (v) => Math.round(v * dpr) / dpr;
    els.thumb.style.width = snap(active.offsetWidth) + 'px';
    els.thumb.style.transform = 'translateX(' + snap(active.offsetLeft) + 'px)';
  }

  // ---- pages --------------------------------------------------------------
  function pageContext() {
    return {
      get snapshot() { return state.snapshot; },
      get job() { return state.job; },
      save(patch) { return window.sw.updateConfig(patch); },
      setStatus,
      refresh() { renderPage(false); },
      setDirty(value) { state.dirty = Boolean(value); },
      viewJob(entry) {
        state.job = entry;
        renderHome();
      },
    };
  }

  function renderPage(keepScroll) {
    const page = SW.pages[state.page];
    const old = els.subpage.querySelector('.pane-body');
    const scroll = keepScroll && old ? old.scrollTop : 0;
    // A re-render right after saving must not wipe the status line of the same page.
    const oldStatus = els.subpage.querySelector('.form-status');
    const carried = oldStatus && oldStatus.textContent ? { className: oldStatus.className, text: oldStatus.textContent } : null;
    els.subpage.replaceChildren(page.render(pageContext()));
    if (carried) {
      const status = els.subpage.querySelector('.form-status');
      if (status) {
        status.className = carried.className;
        status.textContent = carried.text;
      }
    }
    const body = els.subpage.querySelector('.pane-body');
    if (body) body.scrollTop = scroll;
    updateThumb();
    refreshScrollState();
  }

  function showPage(id) {
    state.page = id;
    state.dirty = false;
    SW.closePickers();
    for (const tab of els.tabs.querySelectorAll('.tab')) tab.setAttribute('aria-selected', String(tab.dataset.id === id));
    const oldStatus = els.subpage.querySelector('.form-status');
    if (oldStatus) oldStatus.textContent = '';
    renderPage(false);
  }

  function renderHome() {
    const keep = els.home.querySelector('.pane-body');
    const scroll = keep ? keep.scrollTop : 0;
    els.home.replaceChildren(...SW.renderHome(pageContext()));
    const body = els.home.querySelector('.pane-body');
    if (body) body.scrollTop = scroll;
    refreshScrollState();
  }

  function setSnapshot(snapshot) {
    const first = !state.snapshot;
    state.snapshot = snapshot;
    applyAppearance();
    if (first) {
      buildTabs();
      renderPage(false);
      const failed = Object.values(snapshot.hotkeys || {}).filter((h) => !h.ok && h.accelerator);
      if (failed.length) setStatus('error', '快捷键 ' + failed[0].accelerator + ' ' + failed[0].error, 8000);
    } else if (!state.dirty) {
      renderPage(true);
    }
    renderHome();
  }

  // ---- events from the main process --------------------------------------
  const JOB_STATUS = {
    ocr: ['busy', '正在识别文字…'],
    translate: ['busy', '正在翻译…'],
    done: ['ok', '翻译完成'],
    error: ['error', '翻译失败'],
    saved: ['ok', '截图已保存'],
  };

  window.sw.on('state', setSnapshot);
  window.sw.on('job', (job) => {
    state.job = job;
    renderHome();
    const s = JOB_STATUS[job.status];
    if (s) setStatus(s[0], s[1], job.status === 'done' || job.status === 'saved' || job.status === 'error' ? 6000 : 0);
  });
  window.sw.on('job-clear', () => {
    state.job = null;
    renderHome();
  });
  window.sw.on('capture-error', (message) => setStatus('error', message, 8000));
  window.sw.on('maximized', (value) => {
    els.max.replaceChildren(icon(value ? 'restore' : 'maximize', 16));
    els.max.setAttribute('aria-label', value ? '还原' : '最大化');
    els.max.setAttribute('data-hint', value ? '还原' : '最大化');
  });

  // ---- window chrome -------------------------------------------------------
  document.getElementById('brand-logo').append(SW.logo(24));
  document.getElementById('wc-min').append(icon('minimize', 16));
  document.getElementById('wc-close').append(icon('close', 16));
  document.getElementById('wc-min').addEventListener('click', () => window.sw.window.minimize());
  document.getElementById('wc-close').addEventListener('click', () => window.sw.window.close());
  els.max.addEventListener('click', () => window.sw.window.toggleMaximize());
  document.getElementById('titlebar').addEventListener('dblclick', (event) => {
    if (event.target.closest('.window-controls')) return;
    window.sw.window.toggleMaximize();
  });

  // The sheen on each glass pane follows the pointer.
  document.addEventListener('pointermove', (event) => {
    for (const pane of document.querySelectorAll('.glass')) {
      const r = pane.getBoundingClientRect();
      pane.style.setProperty('--mx', event.clientX - r.left + 'px');
      pane.style.setProperty('--my', event.clientY - r.top + 'px');
    }
  });

  new ResizeObserver(updateThumb).observe(els.tabs);

  // ---- start ---------------------------------------------------------------
  window.sw.getState().then((snapshot) => {
    setSnapshot(snapshot);
    window.sw.window.isMaximized().then((maximized) => {
      els.max.replaceChildren(icon(maximized ? 'restore' : 'maximize', 16));
      els.max.setAttribute('aria-label', maximized ? '还原' : '最大化');
      els.max.setAttribute('data-hint', maximized ? '还原' : '最大化');
    });
  });
})();
