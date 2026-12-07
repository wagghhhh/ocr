'use strict';

const os = require('node:os');
const path = require('node:path');
const { app, Menu, Tray } = require('electron');

const { ConfigStore } = require('./config');
const { History } = require('./history');
const { NativeWorker } = require('./native-worker');
const { HotkeyManager } = require('./hotkeys');
const { CaptureController } = require('./capture');
const { Pipeline } = require('./pipeline');
const { registerIpc } = require('./ipc');
const { createMainWindow, THEME_COLORS } = require('./windows');
const { createIconImage } = require('./icon');
const { disposeEngines } = require('./translate');
const { ensureDir } = require('./util');
const { TARGET_LANGS, OPENAI_PRESETS, ACP_PRESETS, FONT_PRESETS } = require('./presets');

// A test harness can redirect user data so that it never touches the real config.
if (process.env.SCREENWORD_USER_DATA) app.setPath('userData', process.env.SCREENWORD_USER_DATA);

let mainWindow = null;
let tray = null;
let isQuitting = false;

function send(name, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('sw:event', name, payload);
}

function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function startCapture(mode) {
  capture.start(mode).then((result) => {
    if (!result.ok) send('capture-error', result.error);
  });
}

function registerHotkeys() {
  const c = configStore.get().capture;
  hotkeys.register([
    { id: 'translate', accelerator: c.hotkey, handler: () => startCapture('translate') },
    { id: 'save', accelerator: c.hotkeySaveOnly, handler: () => startCapture('save') },
  ]);
}

function applyConfig() {
  registerHotkeys();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(THEME_COLORS[configStore.get().ui.theme] || THEME_COLORS.light);
  }
  send('state', snapshot());
}

function snapshot() {
  return {
    version: app.getVersion(),
    electron: process.versions.electron,
    config: configStore.get(),
    presets: { langs: TARGET_LANGS, openai: OPENAI_PRESETS, acp: ACP_PRESETS, fonts: FONT_PRESETS },
    hotkeys: hotkeys.status,
    ocrLanguages: runtime.ocrLanguages,
    fonts: runtime.fonts,
    history: history.list(),
    paths: { userData: app.getPath('userData'), tempDir },
    system: { release: os.release(), scaleFactor: screenScale() },
  };
}

function screenScale() {
  try {
    return require('electron').screen.getPrimaryDisplay().scaleFactor;
  } catch (err) {
    return 1;
  }
}

let normalBounds = null;

/**
 * Persist the content size and position (not the outer bounds, which include
 * the invisible resize border and would grow by a pixel on every launch).
 */
function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const maximized = mainWindow.isMaximized();
  if (!maximized) normalBounds = mainWindow.getContentBounds();
  if (!normalBounds) return;
  configStore.update({
    window: { width: normalBounds.width, height: normalBounds.height, x: normalBounds.x, y: normalBounds.y, maximized },
  });
}

function closeMainWindow() {
  if (!mainWindow) return;
  if (configStore.get().app.minimizeToTray) mainWindow.hide();
  else {
    isQuitting = true;
    app.quit();
  }
}

function buildTray() {
  tray = new Tray(createIconImage(256));
  tray.setToolTip('ScreenWord');
  const rebuild = () => {
    const c = configStore.get().capture;
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '显示 ScreenWord', click: showMain },
        { type: 'separator' },
        { label: '截图并翻译    ' + (c.hotkey || ''), click: () => startCapture('translate') },
        { label: '仅截图保存    ' + (c.hotkeySaveOnly || ''), click: () => startCapture('save') },
        { type: 'separator' },
        {
          label: '退出',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ])
    );
  };
  rebuild();
  tray.on('click', showMain);
  return rebuild;
}

let configStore;
let history;
let worker;
let hotkeys;
let capture;
let pipeline;
let tempDir;
let rebuildTray;
const runtime = { ocrLanguages: [], fonts: [] };

function bootstrap() {
  app.on('second-instance', showMain);
  // The app lives in the tray; closing the last window does not quit it.
  app.on('window-all-closed', () => {});

  app.whenReady().then(async () => {
    const userData = app.getPath('userData');
    tempDir = ensureDir(path.join(app.getPath('temp'), 'screenword'));
    configStore = new ConfigStore(path.join(userData, 'config.json'));
    await configStore.load();
    history = new History(path.join(userData, 'history.json'));
    history.load();
    worker = new NativeWorker({ log: (message) => console.log('[native]', message) });
    hotkeys = new HotkeyManager();

    mainWindow = createMainWindow(configStore.get());
    pipeline = new Pipeline({
      worker,
      configStore,
      history,
      tempDir,
      emit: (name, payload) => send(name, payload),
      onHistoryChanged: () => send('state', snapshot()),
    });
    capture = new CaptureController({
      worker,
      configStore,
      tempDir,
      getMainWindow: () => mainWindow,
      onResult: (result) => {
        if (result.mode === 'translate' || result.wasVisible) showMain();
        if (result.mode === 'save') pipeline.saved(result);
        else pipeline.run(result).catch((err) => send('capture-error', err.message));
      },
      onCancel: (info) => {
        if (info.wasVisible) showMain();
      },
      onError: (err, info) => {
        if (info.wasVisible) showMain();
        send('capture-error', err.message);
      },
    });

    registerIpc({
      configStore,
      history,
      worker,
      capture,
      pipeline,
      getMainWindow: () => mainWindow,
      snapshot,
      applyConfig,
      closeMainWindow,
      notify: () => send('state', snapshot()),
    });
    registerHotkeys();
    rebuildTray = buildTray();

    mainWindow.on('maximize', () => send('maximized', true));
    mainWindow.on('unmaximize', () => send('maximized', false));
    let saveTimer = null;
    const scheduleSave = () => {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(saveWindowState, 400);
    };
    mainWindow.on('resize', scheduleSave);
    mainWindow.on('move', scheduleSave);
    mainWindow.on('close', (event) => {
      saveWindowState();
      if (!isQuitting && configStore.get().app.minimizeToTray) {
        event.preventDefault();
        mainWindow.hide();
      }
    });
    mainWindow.webContents.once('did-finish-load', () => {
      mainWindow.show();
      if (process.env.SCREENWORD_SCRIPT) {
        require(process.env.SCREENWORD_SCRIPT)({ app, mainWindow, worker, capture, pipeline, send, snapshot, configStore, history, applyConfig }).catch((err) => {
          console.error('audit failed:', err);
          app.exit(1);
        });
      }
    });

    // Warm up the native worker so the first capture is instant, then load OCR languages and fonts.
    worker
      .ping()
      .then(async () => {
        const [languages, fonts] = await Promise.all([worker.languages(), worker.fonts()]);
        runtime.ocrLanguages = languages.languages || [];
        runtime.fonts = fonts.fonts || [];
        send('state', snapshot());
      })
      .catch((err) => {
        console.error('[native] worker unavailable:', err.message);
        send('capture-error', '原生工作进程不可用：' + err.message);
      });
  }).catch((err) => {
    console.error('startup failed:', err);
    app.exit(1);
  });

  app.on('before-quit', () => {
    isQuitting = true;
    hotkeys.unregisterAll();
  });
  app.on('will-quit', async (event) => {
    event.preventDefault();
    try {
      await configStore.flush();
    } catch (err) {
      /* ignore */
    }
    try {
      await disposeEngines();
    } catch (err) {
      /* ignore */
    }
    try {
      await worker.stop();
    } catch (err) {
      /* ignore */
    }
    app.exit(0);
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  bootstrap();
}
