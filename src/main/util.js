'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function newId() {
  return crypto.randomUUID();
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Write JSON atomically: a temp file in the same directory, then rename. */
function writeJsonAtomic(file, data) {
  ensureDir(path.dirname(file));
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return fallback;
  }
}

const INVALID_FILE_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;

/** Expand {yyyy} {MM} {dd} {HH} {mm} {ss} {ms} into a safe file base name. */
function formatFileName(pattern, date) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  const map = {
    yyyy: String(date.getFullYear()),
    MM: pad(date.getMonth() + 1),
    dd: pad(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    ss: pad(date.getSeconds()),
    ms: pad(date.getMilliseconds(), 3),
  };
  const fallback = 'ScreenWord-{yyyy}{MM}{dd}-{HH}{mm}{ss}';
  let name = String(pattern || fallback).replace(/\{(\w+)\}/g, (m, key) => (key in map ? map[key] : m));
  name = name.replace(INVALID_FILE_CHARS, '-').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  return name || 'ScreenWord-' + Date.now();
}

function uniqueFilePath(dir, baseName, ext) {
  let candidate = path.join(dir, baseName + ext);
  let n = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, baseName + '-' + n + ext);
    n += 1;
  }
  return candidate;
}

function truncate(text, max = 400) {
  const s = String(text == null ? '' : text);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

/** Split a command-line argument string, honouring double quotes. A JSON array is used as is. */
function splitArgs(value) {
  const s = String(value || '').trim();
  if (!s) return [];
  if (s.startsWith('[')) {
    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr)) return arr.map((x) => String(x));
    } catch (err) {
      /* fall through to plain splitting */
    }
  }
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(s)) !== null) out.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
  return out;
}

module.exports = { newId, ensureDir, writeJsonAtomic, readJson, formatFileName, uniqueFilePath, truncate, splitArgs };
