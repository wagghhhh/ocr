'use strict';

const path = require('node:path');
const { BrowserWindow, screen } = require('electron');
const { createIconImage } = require('./icon');

const RENDERER = path.join(__dirname, '..', 'renderer');
const PRELOAD = path.join(__dirname, '..', 'preload', 'preload.js');

const MIN_WIDTH = 1080;
const MIN_HEIGHT = 700;
const THEME_COLORS = { light: '#e8eefb', dark: '#0e1326' };

function webPreferences() {
  return {
    preload: PRELOAD,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    spellcheck: false,
    backgroundThrottling: false,
  };
}

/** Keep a saved position only if it is still visible on some display; otherwise centre on the primary one. */
function resolvePosition(saved, width, height) {
  if (!Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return null;
  const bounds = { x: saved.x, y: saved.y, width, height };
  const visible = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return bounds.x < a.x + a.width && bounds.x + width > a.x && bounds.y < a.y + a.height && bounds.y + height > a.y;
  });
  if (!visible) return null;
  return { x: Math.round(bounds.x), y: Math.round(bounds.y) };
}

function createMainWindow(config) {
  const saved = config.window || {};
  const width = Math.round(saved.width);
  const height = Math.round(saved.height);
  const position = resolvePosition(saved, width, height);
  const win = new BrowserWindow({
    width,
    height,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    frame: false,
    backgroundColor: THEME_COLORS[config.ui.theme] || THEME_COLORS.light,
    title: 'ScreenWord',
    icon: createIconImage(256),
    webPreferences: webPreferences(),
  });
  // The constructor size is not the content size of a frameless window (it comes out
  // about two pixels larger), and setPosition() drifts the size at fractional scale
  // factors. setContentBounds() is exact and stable, so the saved content size and
  // position are applied with it once, right after creation.
  const target = position || (() => {
    win.center();
    const b = win.getContentBounds();
    return { x: b.x, y: b.y };
  })();
  win.setContentBounds({ x: target.x, y: target.y, width, height });
  win.loadFile(path.join(RENDERER, 'index.html'));
  if (saved.maximized) win.maximize();
  return win;
}

/** Full-monitor, frameless, always-on-top window used while the user drags a selection. */
function createOverlayWindow(display) {
  const b = display.bounds;
  const win = new BrowserWindow({
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.round(b.width),
    height: Math.round(b.height),
    show: false,
    frame: false,
    backgroundColor: '#000000',
    // A normal window is clamped to the work area, which would leave the taskbar uncovered
    // and stretch the frame; a fullscreen window covers the whole monitor. (Size and
    // move restrictions must not be set here: they make Windows clamp the window again.)
    fullscreen: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: webPreferences(),
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile(path.join(RENDERER, 'overlay.html'));
  return win;
}

module.exports = { createMainWindow, createOverlayWindow, MIN_WIDTH, MIN_HEIGHT, THEME_COLORS };
