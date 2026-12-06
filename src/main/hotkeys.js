'use strict';

const { globalShortcut } = require('electron');

/** Registers the global hotkeys and remembers whether each one could be claimed. */
class HotkeyManager {
  constructor() {
    this.status = {};
  }

  /**
   * @param {Array<{id: string, accelerator: string, handler: () => void}>} actions
   */
  register(actions) {
    globalShortcut.unregisterAll();
    this.status = {};
    for (const action of actions) {
      const accelerator = String(action.accelerator || '').trim();
      if (!accelerator) {
        this.status[action.id] = { ok: false, accelerator: '', error: '未设置' };
        continue;
      }
      try {
        const ok = globalShortcut.register(accelerator, action.handler);
        this.status[action.id] = ok
          ? { ok: true, accelerator }
          : { ok: false, accelerator, error: '已被其他程序占用' };
      } catch (err) {
        this.status[action.id] = { ok: false, accelerator, error: err.message };
      }
    }
    return this.status;
  }

  unregisterAll() {
    globalShortcut.unregisterAll();
    this.status = {};
  }
}

module.exports = { HotkeyManager };
