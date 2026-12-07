'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ipcMain, shell, clipboard } = require('electron');
const openai = require('./translate/openai');
const { testEngine } = require('./translate');

function listDirs(dir) {
  const target = dir && path.isAbsolute(dir) ? path.normalize(dir) : path.join(process.env.SystemDrive || 'C:', path.sep);
  const parent = path.dirname(target);
  const up = parent === target ? null : parent;
  if (!fs.existsSync(target)) return { ok: true, missing: true, path: target, parent: up, dirs: [] };
  try {
    const dirs = fs
      .readdirSync(target, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.isSymbolicLink())
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'zh-CN'));
    return { ok: true, path: target, parent: up, dirs };
  } catch (err) {
    return { ok: false, path: target, parent: up, dirs: [], error: err.message };
  }
}

function listDrives() {
  const drives = [];
  for (let code = 65; code <= 90; code += 1) {
    const root = String.fromCharCode(code) + ':' + path.sep;
    try {
      if (fs.existsSync(root)) drives.push(root);
    } catch (err) {
      /* not accessible */
    }
  }
  return drives;
}

/** Register every IPC handler the renderer can call. ctx provides the app services. */
function registerIpc(ctx) {
  const { configStore, history, worker, capture, pipeline, getMainWindow } = ctx;

  ipcMain.handle('app:state', () => ctx.snapshot());
  ipcMain.handle('config:update', (event, patch) => {
    configStore.update(patch);
    ctx.applyConfig();
    return ctx.snapshot();
  });
  ipcMain.handle('config:preset', (event, kind, id) => {
    configStore.applyPreset(kind, id);
    ctx.applyConfig();
    return ctx.snapshot();
  });
  ipcMain.handle('capture:start', (event, mode) => capture.start(mode === 'save' ? 'save' : 'translate'));
  ipcMain.handle('history:list', () => history.list());
  ipcMain.handle('history:remove', (event, id) => {
    history.remove(id);
    ctx.notify();
    return history.list();
  });
  ipcMain.handle('history:clear', () => {
    history.clear();
    ctx.notify();
    return [];
  });
  ipcMain.handle('history:retry', (event, id) => pipeline.retry(id));
  ipcMain.handle('engine:test', (event, kind, patch) => {
    const config = Object.assign({}, configStore.get(), patch || {});
    return testEngine(kind === 'acp' ? 'acp' : 'openai', config);
  });
  ipcMain.handle('engine:models', (event, cfg) =>
    openai.listModels({ baseUrl: cfg && cfg.baseUrl, apiKey: cfg && cfg.apiKey, timeoutMs: 20000 })
  );
  ipcMain.handle('ocr:languages', async () => (await worker.languages()).languages);
  ipcMain.handle('fonts:list', async () => (await worker.fonts()).fonts);
  ipcMain.handle('fs:dirs', (event, dir) => listDirs(dir));
  ipcMain.handle('fs:drives', () => listDrives());
  ipcMain.handle('fs:reveal', (event, file) => {
    if (file) shell.showItemInFolder(file);
  });
  ipcMain.handle('fs:open', (event, target) => (target ? shell.openPath(target) : Promise.resolve('')));
  ipcMain.handle('clipboard:write', (event, text) => {
    clipboard.writeText(String(text || ''));
    return true;
  });
  ipcMain.handle('window:minimize', () => getMainWindow().minimize());
  ipcMain.handle('window:toggleMaximize', () => {
    const win = getMainWindow();
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  ipcMain.handle('window:isMaximized', () => getMainWindow().isMaximized());
  ipcMain.handle('window:close', () => ctx.closeMainWindow());
}

module.exports = { registerIpc, listDirs, listDrives };
