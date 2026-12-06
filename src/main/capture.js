'use strict';

/**
 * Capture flow: hide the main window, grab the monitor under the cursor, let
 * the user drag a selection on the frozen frame, then crop and save it as PNG.
 */

const fs = require('node:fs');
const path = require('node:path');
const { screen, ipcMain } = require('electron');
const { pathToFileURL } = require('node:url');
const { createOverlayWindow } = require('./windows');
const { ensureDir, formatFileName, uniqueFilePath } = require('./util');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const removeLater = (file) => fs.rm(file, { force: true }, () => {});

class CaptureController {
  /**
   * @param {object} options
   * @param {import('./native-worker').NativeWorker} options.worker
   * @param {import('./config').ConfigStore} options.configStore
   * @param {string} options.tempDir
   * @param {() => import('electron').BrowserWindow} options.getMainWindow
   * @param {(result: object) => void} options.onResult
   * @param {(info: object) => void} options.onCancel
   * @param {(err: Error, info: object) => void} options.onError
   */
  constructor(options) {
    this.worker = options.worker;
    this.configStore = options.configStore;
    this.tempDir = options.tempDir;
    this.getMainWindow = options.getMainWindow;
    this.onResult = options.onResult;
    this.onCancel = options.onCancel;
    this.onError = options.onError;
    this.busy = false;
    this.overlay = null;
    this.session = null;

    ipcMain.on('capture:commit', (event, rect) => this._finish(event, rect));
    ipcMain.on('capture:cancel', (event) => this._finish(event, null));
  }

  /** @param {'translate'|'save'} mode */
  async start(mode) {
    if (this.busy) return { ok: false, error: '截图正在进行中' };
    this.busy = true;
    const main = this.getMainWindow();
    const wasVisible = Boolean(main && main.isVisible() && !main.isMinimized());
    let shot = null;
    try {
      if (wasVisible) {
        main.hide();
        await delay(120);
      }
      const point = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(point);
      const primaryScale = screen.getPrimaryDisplay().scaleFactor || 1;
      shot = path.join(this.tempDir, 'shot-' + Date.now() + '.bmp');
      const info = await this.worker.capture({ x: point.x * primaryScale, y: point.y * primaryScale }, shot);

      const overlay = createOverlayWindow(display);
      this.overlay = overlay;
      this.session = { shot, info, mode, wasVisible };
      overlay.on('closed', () => {
        const session = this.session;
        if (!session) return;
        this.session = null;
        this.overlay = null;
        this.busy = false;
        removeLater(session.shot);
        this.onCancel({ mode: session.mode, wasVisible: session.wasVisible });
      });
      await new Promise((resolve, reject) => {
        overlay.webContents.once('did-finish-load', resolve);
        overlay.webContents.once('did-fail-load', (event, code, description) => reject(new Error('截屏覆盖层加载失败：' + description)));
      });
      overlay.webContents.send('capture:init', {
        imageUrl: pathToFileURL(shot).href,
        imageWidth: info.w,
        imageHeight: info.h,
        scale: info.scale,
        mode,
      });
      overlay.show();
      overlay.focus();
      return { ok: true };
    } catch (err) {
      if (this.overlay) {
        this.session = null;
        const overlay = this.overlay;
        this.overlay = null;
        overlay.destroy();
      }
      if (shot) removeLater(shot);
      this.busy = false;
      if (wasVisible) main.show();
      return { ok: false, error: err.message };
    }
  }

  async _finish(event, rect) {
    const session = this.session;
    const overlay = this.overlay;
    if (!session || !overlay || event.sender !== overlay.webContents) return;
    this.session = null;
    this.overlay = null;
    this.busy = false;

    // Selection is in overlay CSS pixels; convert it to physical pixels of the captured frame.
    const bounds = overlay.getContentBounds();
    const ratioX = session.info.w / bounds.width;
    const ratioY = session.info.h / bounds.height;
    overlay.destroy();

    if (!rect || !(rect.w > 0) || !(rect.h > 0)) {
      removeLater(session.shot);
      this.onCancel({ mode: session.mode, wasVisible: session.wasVisible });
      return;
    }

    const physical = {
      x: Math.round(rect.x * ratioX),
      y: Math.round(rect.y * ratioY),
      w: Math.round(rect.w * ratioX),
      h: Math.round(rect.h * ratioY),
    };
    try {
      const config = this.configStore.get();
      ensureDir(config.capture.saveDir);
      const savedPath = uniqueFilePath(config.capture.saveDir, formatFileName(config.capture.fileNamePattern, new Date()), '.png');
      const cropped = await this.worker.crop(session.shot, physical, savedPath);
      removeLater(session.shot);
      this.onResult({
        mode: session.mode,
        wasVisible: session.wasVisible,
        imagePath: savedPath,
        savedPath,
        rect: { x: physical.x, y: physical.y, w: cropped.w, h: cropped.h },
      });
    } catch (err) {
      removeLater(session.shot);
      this.onError(err, { mode: session.mode, wasVisible: session.wasVisible });
    }
  }
}

module.exports = { CaptureController };
