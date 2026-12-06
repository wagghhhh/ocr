'use strict';

/**
 * Runs one of the Electron-driven checks (ui | drag) against the real app with
 * an isolated user-data directory, and forwards its exit code.
 *
 *   node scripts/run-test.js ui
 *   node scripts/run-test.js drag
 */

const path = require('node:path');
const { spawn } = require('node:child_process');

const kind = ['drag', 'e2e'].includes(process.argv[2]) ? process.argv[2] : 'ui';
const script = path.join(__dirname, { ui: 'ui-audit.js', drag: 'drag-test.js', e2e: 'e2e-test.js' }[kind]);
const root = path.join(__dirname, '..');
const electron = require('electron');

const env = Object.assign({}, process.env, {
  SCREENWORD_USER_DATA: path.join(root, '.tmp', kind + '-userdata'),
  SCREENWORD_SCRIPT: script,
  // Inside Electron process.execPath is the Electron binary; tests that spawn a Node
  // script (the mock ACP agent) need the real Node.
  SW_NODE: process.execPath,
});
delete env.SCREENWORD_AUDIT;

const child = spawn(electron, [root].concat(process.argv.slice(3)), { env, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code === null ? 1 : code));
