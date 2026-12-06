'use strict';

/**
 * Smoke test for the native worker: start it, list OCR languages, recognise a
 * generated sample image, capture the screen and crop a region.
 * Usage: node scripts/check-worker.js
 */

const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { NativeWorker, POWERSHELL } = require('../src/main/native-worker');

const root = path.join(__dirname, '..');
const tmp = path.join(root, '.tmp');
fs.mkdirSync(tmp, { recursive: true });

(async () => {
  const worker = new NativeWorker({ log: (m) => console.error('[log]', m) });
  const out = {};
  const t0 = Date.now();
  out.ping = await worker.ping();
  out.startMs = Date.now() - t0;
  out.languages = await worker.languages();

  const sample = path.join(tmp, 'ocr-sample.png');
  execFileSync(
    POWERSHELL,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(root, 'test', 'fixtures', 'make-sample.ps1'), '-Out', sample],
    { stdio: 'inherit' }
  );
  const tags = (out.languages.languages || []).map((l) => l.tag);
  const zh = tags.find((t) => t.toLowerCase().startsWith('zh'));
  const en = tags.find((t) => t.toLowerCase().startsWith('en'));
  out.ocrAuto = await worker.ocr(sample, { lang: 'auto' });
  out.ocrZh = zh ? await worker.ocr(sample, { lang: zh }) : '(no Chinese OCR language installed)';
  out.ocrEn = en ? await worker.ocr(sample, { lang: en }) : '(no English OCR language installed)';
  out.ocrScaled = await worker.ocr(sample, { lang: 'auto', scale: 2 });

  const shot = path.join(tmp, 'screen.bmp');
  out.capture = await worker.capture({ x: 100, y: 100 }, shot);
  out.captureFileSize = fs.statSync(shot).size;
  const crop = path.join(tmp, 'crop.png');
  out.crop = await worker.crop(shot, { x: 0, y: 0, w: 480, h: 320 }, crop);
  out.cropOcr = await worker.ocr(crop, { lang: 'auto' });

  await worker.stop();
  console.log(JSON.stringify(out, null, 2));
})().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
