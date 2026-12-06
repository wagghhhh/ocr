'use strict';

/**
 * End-to-end test of the capture pipeline against the real app:
 *
 *   node scripts/run-test.js e2e
 *
 * It drives the real capture overlay with synthesized input events and uses a
 * local mock of an OpenAI-compatible API and the mock ACP agent, so no network
 * and no API key are needed. Screenshots taken during the test are deleted at
 * the end.
 */

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

module.exports = async function runE2E({ app, mainWindow, worker, capture, configStore, history, applyConfig }) {
  const root = app.getAppPath();
  const dir = path.join(root, '.tmp', 'e2e');
  const shots = path.join(dir, 'shots');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(shots, { recursive: true });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const log = (message) => console.log('E2E ' + message);
  const results = [];
  let ok = true;
  const check = (name, pass, detail) => {
    results.push({ name, pass: Boolean(pass), detail: detail === undefined ? null : detail });
    if (!pass) ok = false;
    log(name + ': ' + (pass ? 'PASS' : 'FAIL') + (detail !== undefined ? ' ' + JSON.stringify(detail) : ''));
  };

  await worker.ping();
  for (let i = 0; i < 40 && !mainWindow.webContents; i += 1) await sleep(100);
  await sleep(1500);

  // ---- mock OpenAI-compatible server -------------------------------------
  const requests = [];
  let serverMode = 'ok';
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const json = JSON.parse(body || '{}');
      requests.push({ url: req.url, json });
      if (serverMode === 'fail') {
        res.statusCode = 500;
        res.end('{"error":"boom"}');
        return;
      }
      const content = json.messages[json.messages.length - 1].content;
      const isImage = Array.isArray(content) && content.some((part) => part.type === 'image_url');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: isImage ? 'MOCK-IMAGE-TRANSLATION' : 'MOCK-TEXT-TRANSLATION' } }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1';
  const mockAgent = path.join(root, 'test', 'fixtures', 'mock-acp-agent.js');

  configStore.update({
    capture: { saveDir: shots },
    openai: { preset: 'custom', baseUrl, apiKey: 'sk-test', model: 'mock-model', supportsImage: true },
    translate: { engine: 'openai', sendImage: false, targetLang: 'zh-Hans', timeoutSec: 30 },
    acp: { preset: 'custom', command: process.env.SW_NODE || 'node', args: JSON.stringify([mockAgent]), permission: 'reject_once', timeoutSec: 30 },
  });
  applyConfig();

  const pngs = () => fs.readdirSync(shots).filter((f) => f.endsWith('.png')).sort();
  const waitFor = async (predicate, timeoutMs = 30000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = predicate();
      if (value) return value;
      await sleep(100);
    }
    return null;
  };

  /** Start a capture, drag a selection on the overlay, wait for the result. */
  async function captureWithDrag(mode, rect) {
    const known = new Set(history.list().map((e) => e.id));
    const filesBefore = new Set(pngs());
    const started = await capture.start(mode);
    if (!started.ok) return { error: started.error };
    const overlay = await waitFor(() => capture.overlay, 8000);
    if (!overlay) return { error: 'overlay was not created' };
    await sleep(700);
    const hidden = !mainWindow.isVisible();
    const overlayRect = overlay.getContentBounds();
    const frame = { w: capture.session.info.w, h: capture.session.info.h };
    const wc = overlay.webContents;
    const input = (type, x, y) => wc.sendInputEvent({ type, x, y, button: 'left', buttons: type === 'mouseUp' ? 0 : 1, clickCount: 1 });
    input('mouseDown', rect.x, rect.y);
    input('mouseMove', rect.x + rect.w / 2, rect.y + rect.h / 2);
    input('mouseMove', rect.x + rect.w, rect.y + rect.h);
    input('mouseUp', rect.x + rect.w, rect.y + rect.h);
    if (mode === 'save') {
      const file = await waitFor(() => pngs().find((f) => !filesBefore.has(f)), 15000);
      return { hidden, overlay: overlayRect, frame, file: file ? path.join(shots, file) : null };
    }
    const entry = await waitFor(() => {
      const found = history.list().find((e) => !known.has(e.id));
      return found && (found.status === 'done' || found.status === 'error') ? found : null;
    }, 30000);
    return { hidden, overlay: overlayRect, frame, entry };
  }

  const rect = { x: 380, y: 260, w: 520, h: 220 };
  const { screen } = require('electron');
  const display = screen.getPrimaryDisplay();

  // 1. save only: the PNG is written on mouse-up, nothing else happens
  {
    const result = await captureWithDrag('save', rect);
    check('截屏时主窗口已隐藏', result.hidden === true);
    check('仅截图：松开鼠标即保存 PNG', Boolean(result.file) && fs.existsSync(result.file), { file: result.file && path.basename(result.file) });
    const buffer = fs.readFileSync(result.file);
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    const expected = {
      width: Math.round(rect.w * result.frame.w / result.overlay.width),
      height: Math.round(rect.h * result.frame.h / result.overlay.height),
    };
    check('保存的 PNG 尺寸等于选区的物理像素', width === expected.width && height === expected.height, { width, height, expected });
    check('覆盖层盖满整块屏幕（含任务栏）', Math.abs(result.overlay.width - display.bounds.width) <= 1 && Math.abs(result.overlay.height - display.bounds.height) <= 1, { overlay: result.overlay, display: display.bounds });
    await sleep(500);
    check('截图结束后主窗口重新显示', mainWindow.isVisible());
  }

  // 2. OCR text -> translation API
  {
    requests.length = 0;
    serverMode = 'ok';
    const result = await captureWithDrag('translate', rect);
    const entry = result.entry;
    check('截图并翻译：任务完成', Boolean(entry) && entry.status === 'done', entry ? { status: entry.status, error: entry.error } : null);
    if (entry) {
      check('Windows OCR 识别出文字', entry.ocrText.trim().length > 0, { chars: entry.ocrText.length });
      check('OCR 文本被送到翻译接口', entry.inputMode === 'text' && entry.translatedText === 'MOCK-TEXT-TRANSLATION', { inputMode: entry.inputMode, text: entry.translatedText });
      check('截图在翻译前已保存', fs.existsSync(entry.imagePath), { imagePath: path.basename(entry.imagePath) });
      const sent = requests[requests.length - 1];
      const text = sent && sent.json.messages[sent.json.messages.length - 1].content;
      check('请求体包含 OCR 文本', typeof text === 'string' && text.includes(entry.ocrText), null);
    }
    await sleep(600);
    const shown = JSON.parse(await mainWindow.webContents.executeJavaScript(
      'JSON.stringify({ badge: (document.querySelector("#home .badge") || {}).textContent || "", translation: (document.querySelectorAll("#home .text-block")[1] || {}).textContent || "" })',
      true
    ));
    check('主页面显示译文', shown.badge === '完成' && shown.translation === 'MOCK-TEXT-TRANSLATION', shown);
  }

  // 3. image direct: the screenshot itself goes to the API
  {
    requests.length = 0;
    configStore.update({ translate: { sendImage: true } });
    applyConfig();
    const result = await captureWithDrag('translate', rect);
    const entry = result.entry;
    check('图片直传：任务完成且走图片通道', Boolean(entry) && entry.status === 'done' && entry.inputMode === 'image', entry ? { status: entry.status, inputMode: entry.inputMode, error: entry.error } : null);
    const sent = requests[requests.length - 1];
    const content = sent && sent.json.messages[sent.json.messages.length - 1].content;
    const image = Array.isArray(content) ? content.find((part) => part.type === 'image_url') : null;
    check('请求体包含截图的 data URL', Boolean(image) && /^data:image\/png;base64,[A-Za-z0-9+/=]{100,}/.test(image.image_url.url), image ? { length: image.image_url.url.length } : null);
    if (entry) check('图片直传的译文来自接口', entry.translatedText === 'MOCK-IMAGE-TRANSLATION', { text: entry.translatedText });
  }

  // 4. translation failure: the screenshot is still saved
  {
    serverMode = 'fail';
    configStore.update({ translate: { sendImage: false } });
    applyConfig();
    const result = await captureWithDrag('translate', rect);
    const entry = result.entry;
    check('翻译失败时任务标记为失败', Boolean(entry) && entry.status === 'error' && /HTTP 500/.test(entry.error || ''), entry ? { status: entry.status, error: entry.error } : null);
    if (entry) check('翻译失败时截图仍已保存', fs.existsSync(entry.imagePath), null);
    serverMode = 'ok';
  }

  // 5. cancelling the capture saves nothing
  {
    const filesBefore = new Set(pngs());
    const known = new Set(history.list().map((e) => e.id));
    const started = await capture.start('translate');
    const overlay = await waitFor(() => capture.overlay, 8000);
    await sleep(500);
    if (overlay) {
      overlay.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      overlay.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    }
    await sleep(1200);
    const newFiles = pngs().filter((f) => !filesBefore.has(f));
    const newEntries = history.list().filter((e) => !known.has(e.id));
    check('取消截屏：不保存文件、不产生记录', started.ok && newFiles.length === 0 && newEntries.length === 0 && !capture.overlay, { newFiles: newFiles.length, newEntries: newEntries.length });
    check('取消后主窗口恢复显示', mainWindow.isVisible());
  }

  // 6. ACP harness: falls back to OCR text when the agent cannot take images
  {
    process.env.MOCK_IMAGE = '0';
    configStore.update({ translate: { engine: 'acp', sendImage: true }, acp: { args: JSON.stringify([mockAgent, 'text-only']) } });
    applyConfig();
    const result = await captureWithDrag('translate', rect);
    const entry = result.entry;
    check('ACP：任务完成并回退为 OCR 文本', Boolean(entry) && entry.status === 'done' && entry.engine === 'acp' && entry.inputMode === 'text', entry ? { status: entry.status, engine: entry.engine, inputMode: entry.inputMode, error: entry.error } : null);
    if (entry) {
      check('ACP：回退原因写入提示', /图片输入/.test(entry.note || ''), { note: entry.note });
      check('ACP：译文来自 Harness', /^【译文】TEXT/.test(entry.translatedText || ''), { text: entry.translatedText });
    }
  }

  // 7. ACP harness with image support
  {
    process.env.MOCK_IMAGE = '1';
    configStore.update({ acp: { args: JSON.stringify([mockAgent, 'with-image']) } });
    applyConfig();
    const result = await captureWithDrag('translate', rect);
    const entry = result.entry;
    check('ACP：支持图片时直接发送截图', Boolean(entry) && entry.status === 'done' && entry.inputMode === 'image', entry ? { status: entry.status, inputMode: entry.inputMode, error: entry.error } : null);
    if (entry) check('ACP：图片通道的译文', /^【译文】IMAGE/.test(entry.translatedText || ''), { text: entry.translatedText });
    delete process.env.MOCK_IMAGE;
  }

  // ---- clean up: no screenshots of the user's desktop are left behind ----
  history.clear();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
  log('RESULT ' + (ok ? 'PASS' : 'FAIL') + ' (' + results.filter((r) => r.pass).length + '/' + results.length + ')');
  app.exit(ok ? 0 : 2);
};
