#!/usr/bin/env node
'use strict';

// The official tarxDesktop bridge (tarx-agent-ux desktop/src/computer-preload.cjs)
// is vendored into electron/computer/ and exposed from the sandboxed preload as a
// verbatim copy. This check keeps the two in lockstep and pins the wiring.

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const checks = [];
const record = (name, pass, detail, severity = 'P0') => checks.push({ name, pass: Boolean(pass), detail, severity });

const preload = read('electron/preload.js');
const officialRaw = read('electron/computer/computer-preload.cjs');
const marker = '// ── Official tarxDesktop bridge (tarx-agent-ux desktop/src/computer-preload.cjs) ──';
const markerAt = preload.indexOf(marker);
const inlined = markerAt >= 0 ? preload.slice(markerAt).split('\n').slice(3).join('\n').trim() : '';
const officialBody = officialRaw.split("const { contextBridge, ipcRenderer } = require('electron')\n").slice(1).join('').trim();

record('official_bridge_vendored', fs.existsSync(path.join(root, 'electron/computer/computer-preload.cjs')) && fs.existsSync(path.join(root, 'electron/computer/computer-ipc.cjs')), 'electron/computer holds the official modules');
record('tarxDesktop_exposed_verbatim', inlined.length > 0 && inlined === officialBody, 'window.tarxDesktop body matches the official computer-preload.cjs');
record('tarxDesktop_bridge_not_aliased', preload.includes("exposeInMainWorld('tarxDesktop'") && preload.includes("exposeInMainWorld('__TARX_DESKTOP__'"), 'both bridges stay exposed; the legacy name is unchanged');
record('official_ipc_installed', read('electron/desktop-computer.js').includes('installComputerIPC(') && read('electron/main.js').includes('installDesktopComputer('), 'main wires the official tarx:computer IPC');
record('computer_contract_methods_preload', ['desktopStatus', 'prepare', 'status', 'connect', 'request', 'receipt', 'permissionLayout', 'onPermission', 'start', 'apps', 'windows', 'launch', 'observe', 'act', 'stop', 'onState'].every((name) => inlined.includes(name)), 'official method names present');
const failed = checks.filter((check) => !check.pass);
console.log(JSON.stringify({ ok: failed.length === 0, status: failed.length === 0 ? 'desktop_computer_bridge_green' : 'desktop_computer_bridge_red', checks, failed: failed.length }, null, 2));
process.exit(failed.length === 0 ? 0 : 1);
