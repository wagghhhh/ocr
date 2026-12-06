'use strict';

/**
 * Window drag test: looks for flicker, blank frames and lagging content while
 * the main window is moved or resized.
 *
 *   node scripts/run-test.js drag
 *
 * Checks:
 *   1. programmatic-move  Win32 SetWindowPos in small steps (the same call the OS makes
 *                         while a window is dragged), a desktop capture after each step
 *   2. mouse-drag         the OS move loop, driven by real (synthesized) mouse input
 *   3. mouse-resize       the bottom-right corner, driven by real mouse input
 *   4. bounds-stability   the saved window size survives repeated moves and restores
 *
 * Every frame is compared pixel by pixel with a reference captured at rest.
 * A frame passes when fewer than 3% of its sampled pixels differ (1% for the
 * title-bar region in the resize test), taking the best of nine alignments
 * within +-1px so that rounding of the window rectangle is not mistaken for
 * flicker. A 6px misregistration is measured first to prove the detector reacts.
 *
 * The glass sheen follows the pointer, so the pointer is parked outside the
 * window for check 1 and travels with the window for checks 2 and 3; each
 * check has its own reference taken under the same pointer condition.
 */

const fs = require('node:fs');
const path = require('node:path');

const LIMIT_FULL = 0.03;
const LIMIT_BRAND = 0.01;
const PAD = 1;

module.exports = async function runDragTest({ app, mainWindow, worker, snapshot }) {
  const { screen } = require('electron');
  const root = app.getAppPath();
  const outDir = path.join(root, '.tmp', 'drag');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const log = (message) => console.log('DRAG ' + message);
  const report = { generatedAt: new Date().toISOString(), tests: [], ok: true };

  for (let i = 0; i < 40 && !(snapshot().fonts || []).length; i += 1) await sleep(250);
  await sleep(800);

  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor;
  const work = display.workArea;
  const phys = (v) => Math.round(v * scale);
  const cursorStart = await worker.request('cursor', {});
  const hwnd = mainWindow.getNativeWindowHandle().readBigUInt64LE(0).toString(16);
  const rects = async () => worker.request('winrect', { hwnd });
  const frameOf = async () => {
    const r = await rects();
    return r.frame.hr === 0 ? r.frame : r.window;
  };

  // Start from a known size and position with room to move and grow inside the work area.
  const home = { x: 234, y: 108, width: 1240, height: 800 };
  if (home.x + home.width + 200 > work.x + work.width || home.y + home.height + 100 > work.y + work.height) {
    home.x = work.x + 8;
    home.y = work.y + 8;
  }
  mainWindow.setContentBounds(home);
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.show();
  mainWindow.focus();
  await sleep(800);

  const frame = await frameOf();
  report.frame = frame;
  report.scale = scale;
  log('window frame ' + JSON.stringify(frame) + ' scale=' + scale);
  const CW = frame.w - 2 * PAD;
  const CH = frame.h - 2 * PAD;
  const FULL = { x: 0, y: 0, w: CW, h: CH };
  const BRAND = { x: 0, y: 0, w: phys(280), h: phys(48) };
  const region = (x, y, w, h, file) => worker.request('region', { x, y, w, h, out: file });
  const captureFrame = (f, file) => region(f.x - PAD, f.y - PAD, f.w + 2 * PAD, f.h + 2 * PAD, file);
  const framesIn = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.bmp')).sort().map((f) => path.join(dir, f));
  const sameRect = (a, b) => Math.abs(a.x - b.x) <= 3 && Math.abs(a.y - b.y) <= 3 && Math.abs(a.w - b.w) <= 3 && Math.abs(a.h - b.h) <= 3;

  /** Best alignment within +-PAD pixels: the frame matches if any alignment is close to the reference. */
  async function bestDiff(reference, frameFile, rect) {
    let best = 1;
    let at = [0, 0];
    for (let dy = -PAD; dy <= PAD; dy += 1) {
      for (let dx = -PAD; dx <= PAD; dx += 1) {
        const d = (await worker.request('diff', {
          a: reference, b: frameFile,
          aOffset: { x: dx + PAD, y: dy + PAD }, bOffset: { x: PAD, y: PAD },
          rect, step: 2, threshold: 36,
        })).diff;
        if (d < best) {
          best = d;
          at = [dx, dy];
        }
        if (best < 0.002) return { diff: best, at };
      }
    }
    return { diff: best, at };
  }

  async function analyse(name, reference, frames, rect, limit) {
    let max = 0;
    let sum = 0;
    let worst = -1;
    let over = 0;
    for (let i = 0; i < frames.length; i += 1) {
      const d = (await bestDiff(reference, frames[i], rect)).diff;
      sum += d;
      if (d > max) {
        max = d;
        worst = i;
      }
      if (d > limit) over += 1;
    }
    const pass = frames.length > 0 && over === 0;
    if (!pass) {
      report.ok = false;
      if (worst >= 0) await worker.request('crop', { src: frames[worst], x: 0, y: 0, w: Math.min(frame.w, 1200), h: Math.min(frame.h, 800), out: path.join(outDir, name + '-worst.png') });
    }
    const entry = { name, frames: frames.length, maxDiff: +max.toFixed(4), meanDiff: +(sum / Math.max(1, frames.length)).toFixed(4), overLimit: over, limit, worstFrame: worst, pass };
    report.tests.push(entry);
    log(entry.name + ': frames=' + entry.frames + ' max=' + entry.maxDiff + ' mean=' + entry.meanDiff + ' over=' + over + ' -> ' + (pass ? 'PASS' : 'FAIL'));
    return entry;
  }

  // Reference A: pointer parked outside the window (top-left corner of the desktop).
  await worker.request('cursor', { x: phys(work.x) + 4, y: phys(work.y) + 4 });
  await sleep(500);
  const referenceA = path.join(outDir, 'reference-a.bmp');
  await captureFrame(frame, referenceA);

  const shifted = path.join(outDir, 'shifted.bmp');
  await region(frame.x + 6, frame.y, frame.w, frame.h, shifted);
  report.detectorSensitivity = +(await worker.request('diff', { a: referenceA, b: shifted, rect: FULL, step: 2, threshold: 36 })).diff.toFixed(4);
  log('detector sensitivity (6px misregistration) = ' + report.detectorSensitivity);
  if (report.detectorSensitivity < 0.002) {
    report.ok = false;
    log('FAIL detector is not sensitive enough; results below are not trustworthy');
  }

  // 1. programmatic move through SetWindowPos: position only, size untouched
  {
    const steps = 20;
    const frames = [];
    const own = (await rects()).window;
    for (let i = 1; i <= steps; i += 1) {
      await worker.request('movewin', { hwnd, x: own.x + 12 * i, y: own.y + 6 * i });
      await sleep(40);
      const f = await frameOf();
      const file = path.join(outDir, 'move-' + String(i).padStart(3, '0') + '.bmp');
      await captureFrame(f, file);
      frames.push(file);
    }
    await worker.request('movewin', { hwnd, x: own.x, y: own.y });
    await sleep(400);
    await analyse('programmatic-move', referenceA, frames, FULL, LIMIT_FULL);
  }

  // Reference B: pointer on the title bar, where the real drag will grab the window.
  const grab = { x: frame.x + phys(300), y: frame.y + phys(24) };
  await worker.request('cursor', { x: grab.x, y: grab.y });
  await sleep(500);
  const referenceB = path.join(outDir, 'reference-b.bmp');
  await captureFrame(frame, referenceB);

  // 2. real mouse drag. Safety first: the root window under the grab point must be this window.
  const at = await worker.request('windowat', { x: grab.x, y: grab.y });
  if (at.root !== hwnd) {
    report.ok = false;
    report.tests.push({ name: 'mouse-drag', pass: false, reason: 'another window is on top at the grab point', windowAtGrab: at, hwnd });
    log('mouse-drag FAIL: another window is on top ' + JSON.stringify(at));
  } else {
    const setting = await worker.request('setting', {});
    report.dragFullWindows = setting.dragFullWindows;
    if (String(setting.dragFullWindows) === '0') log('note: Windows is set to show only the outline while dragging');

    const dx = 160;
    const dy = 80;
    await worker.request('drag', {
      x0: grab.x, y0: grab.y, x1: grab.x + phys(dx), y1: grab.y + phys(dy),
      steps: 24, delayMs: 16, hwnd, w: frame.w, h: frame.h, pad: PAD,
      outDir: path.join(outDir, 'drag'),
    }, 60000);
    const after = mainWindow.getContentBounds();
    // Windows swallows the movement below its drag threshold, so the window ends a few pixels short.
    const moved = after.x - home.x >= dx - 16 && after.x - home.x <= dx + 3 && after.y - home.y >= dy - 10 && after.y - home.y <= dy + 3;
    report.dragMoved = { expected: { x: home.x + dx, y: home.y + dy }, actual: { x: after.x, y: after.y }, ok: moved };
    log('mouse-drag moved=' + JSON.stringify(report.dragMoved));
    if (!moved) report.ok = false;
    await analyse('mouse-drag', referenceB, framesIn(path.join(outDir, 'drag')), FULL, LIMIT_FULL);
    mainWindow.setContentBounds(home);
    await sleep(500);

    // 3. real resize drag of the right edge (mid-height, clear of the rounded corners);
    //    the title bar must stay rock steady while the layout below it changes
    const rdx = 120;
    // The resize hot zone of a frameless window is the invisible border outside the visible frame.
    const own = (await rects()).window;
    const edge = { x: own.x + own.w - 3, y: frame.y + Math.round(frame.h * 0.55) };
    const atEdge = await worker.request('windowat', { x: edge.x, y: edge.y });
    if (atEdge.root !== hwnd) {
      report.ok = false;
      report.tests.push({ name: 'mouse-resize', pass: false, reason: 'another window is on top at the edge', windowAtGrab: atEdge, hwnd });
      log('mouse-resize FAIL: another window is on top ' + JSON.stringify(atEdge));
    } else {
      await worker.request('drag', {
        x0: edge.x, y0: edge.y, x1: edge.x + phys(rdx), y1: edge.y,
        steps: 16, delayMs: 16, hwnd, w: frame.w + phys(rdx), h: frame.h, pad: PAD,
        outDir: path.join(outDir, 'resize'),
      }, 60000);
      const sized = mainWindow.getContentBounds();
      const resized = sized.width - home.width >= rdx - 16 && sized.width - home.width <= rdx + 4 && Math.abs(sized.height - home.height) <= 2;
      report.resizeResult = { expected: { width: home.width + rdx, height: home.height }, actual: { width: sized.width, height: sized.height }, ok: resized };
      log('mouse-resize result=' + JSON.stringify(report.resizeResult));
      if (!resized) report.ok = false;
      await analyse('mouse-resize', referenceB, framesIn(path.join(outDir, 'resize')), BRAND, LIMIT_BRAND);
      mainWindow.setContentBounds(home);
      await sleep(400);
    }
  }

  // 4. bounds stability: restoring the saved content size must not drift (the position may
  //    differ by one DIP because Windows stores whole physical pixels)
  {
    const seen = [];
    for (let i = 0; i < 5; i += 1) {
      mainWindow.setContentBounds(home);
      await sleep(120);
      seen.push(mainWindow.getContentBounds());
    }
    const stable = seen.every((c) => c.width === home.width && c.height === home.height && Math.abs(c.x - home.x) <= 1 && Math.abs(c.y - home.y) <= 1);
    report.boundsStable = { pass: stable, seen };
    report.tests.push({ name: 'bounds-stability', pass: stable });
    log('bounds-stability: ' + (stable ? 'PASS' : 'FAIL') + ' ' + JSON.stringify(seen[seen.length - 1]));
    if (!stable) report.ok = false;
  }

  mainWindow.setAlwaysOnTop(false);
  await worker.request('cursor', { x: cursorStart.x, y: cursorStart.y });
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  log('RESULT ' + (report.ok ? 'PASS' : 'FAIL'));
  app.exit(report.ok ? 0 : 2);
};
