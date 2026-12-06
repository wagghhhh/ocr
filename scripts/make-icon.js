'use strict';

/**
 * Exports the application icon (drawn in code by src/main/icon.js) as a Windows
 * .ico file, for shortcuts and packaging.
 *
 *   node scripts/make-icon.js
 */

const fs = require('node:fs');
const path = require('node:path');
const { renderIcon } = require('../src/main/icon');

const png = renderIcon(256);
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(1, 4); // one image

const entry = Buffer.alloc(16);
entry[0] = 0; // width 256
entry[1] = 0; // height 256
entry.writeUInt16LE(1, 4); // colour planes
entry.writeUInt16LE(32, 6); // bits per pixel
entry.writeUInt32LE(png.length, 8); // size of the image data
entry.writeUInt32LE(header.length + entry.length, 12); // offset of the image data

const out = path.join(__dirname, '..', 'assets', 'screenword.ico');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([header, entry, png]));
console.log('wrote ' + out + ' (' + fs.statSync(out).size + ' bytes)');
