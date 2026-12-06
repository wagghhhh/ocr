'use strict';

/**
 * Windows native OCR wrapper: normalises the text and, in "auto" scale mode,
 * re-runs recognition on an enlarged copy when the recognised lines are small.
 */

const CJK = '\u2E80-\u2FFF\u3000-\u303F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF';
const CJK_SPACE = new RegExp('([' + CJK + '])[ \\t]+(?=[' + CJK + '])', 'g');

/** Windows OCR puts a space between every CJK glyph; drop those, keep real word spaces. */
function normalizeLine(text) {
  return String(text || '').replace(CJK_SPACE, '$1').replace(/[ \t]{2,}/g, ' ').trim();
}

function normalizeLines(lines, fallbackText) {
  const source = lines && lines.length ? lines : String(fallbackText || '').split('\n').map((text) => ({ text }));
  return source.map((line) => normalizeLine(line.text)).filter(Boolean).join('\n');
}

function median(values) {
  const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  return sorted[Math.floor(sorted.length / 2)];
}

async function recognize(worker, imagePath, options = {}) {
  const language = options.language || 'auto';
  const mode = String(options.scale || 'auto');
  const started = Date.now();
  let scale = mode === 'auto' ? 1 : Math.max(1, Math.min(4, Number(mode) || 1));
  let result = await worker.ocr(imagePath, { language, scale });
  let note = null;

  if (mode === 'auto' && result.lines && result.lines.length) {
    const lineHeight = median(result.lines.filter((l) => l.rect).map((l) => l.rect.h / (result.scale || 1)));
    if (lineHeight > 0 && lineHeight < 30) {
      const target = Math.min(3, Math.max(1.5, Math.round((34 / lineHeight) * 2) / 2));
      if (target > 1) {
        const enlarged = await worker.ocr(imagePath, { language, scale: target });
        if (enlarged.text && enlarged.text.length >= (result.text || '').length * 0.6) {
          result = enlarged;
          note = '小字已放大 ' + target + '× 识别';
        }
      }
    }
  }

  return {
    text: normalizeLines(result.lines, result.text),
    lines: result.lines || [],
    language: result.lang,
    scale: result.scale,
    ms: Date.now() - started,
    note,
  };
}

module.exports = { recognize, normalizeLine, normalizeLines };
