'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
const listeners = new Map();

ipcRenderer.on('sw:event', (event, name, payload) => {
  const set = listeners.get(name);
  if (set) for (const cb of set) cb(payload);
});

function on(name, callback) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(callback);
  return () => listeners.get(name).delete(callback);
}

contextBridge.exposeInMainWorld('sw', {
  // main window
  getState: () => invoke('app:state'),
  updateConfig: (patch) => invoke('config:update', patch),
  applyPreset: (kind, id) => invoke('config:preset', kind, id),
  startCapture: (mode) => invoke('capture:start', mode),
  history: {
    list: () => invoke('history:list'),
    remove: (id) => invoke('history:remove', id),
    clear: () => invoke('history:clear'),
    retry: (id) => invoke('history:retry', id),
  },
  testEngine: (kind, patch) => invoke('engine:test', kind, patch),
  listModels: (cfg) => invoke('engine:models', cfg),
  ocrLanguages: () => invoke('ocr:languages'),
  fonts: () => invoke('fonts:list'),
  listDirs: (dir) => invoke('fs:dirs', dir),
  drives: () => invoke('fs:drives'),
  reveal: (file) => invoke('fs:reveal', file),
  openPath: (target) => invoke('fs:open', target),
  copyText: (text) => invoke('clipboard:write', text),
  window: {
    minimize: () => invoke('window:minimize'),
    toggleMaximize: () => invoke('window:toggleMaximize'),
    close: () => invoke('window:close'),
    isMaximized: () => invoke('window:isMaximized'),
  },
  on,
  // capture overlay
  capture: {
    onInit: (callback) => ipcRenderer.once('capture:init', (event, payload) => callback(payload)),
    commit: (rect) => ipcRenderer.send('capture:commit', rect),
    cancel: () => ipcRenderer.send('capture:cancel'),
  },
});
