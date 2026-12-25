#!/usr/bin/env node
'use strict';

// The official tarxDesktop bridge (tarx-agent-ux desktop/src/computer-preload.cjs)
// is vendored into electron/computer/ and exposed from the sandboxed preload as a
// verbatim copy. This check keeps the two in lockstep and pins the wiring.

const fs = require('node:fs');
const os = require('node:os');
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
record('governed_computer_use_channels', ['computer-use:status', 'computer-use:observe', 'computer-use:run-step', 'computer-use:cancel', 'computerUse'].every((name) => inlined.includes(name) && read('electron/computer/computer-ipc.cjs').includes(name === 'computerUse' ? 'computer-use:status' : name)), 'governed computer-use channels stay on the existing host IPC');

const main = read('electron/main.js');
const menuStart = main.indexOf('function buildMenu()');
const menuEnd = main.indexOf('function showAbout()');
const menu = menuStart >= 0 && menuEnd > menuStart ? main.slice(menuStart, menuEnd) : '';
record('stop_computer_use_in_existing_menu', menu.includes("label: 'Stop computer use'") && menu.includes("accelerator: 'CommandOrControl+Shift+Escape'") && menu.includes('desktopComputer?.session?.stop()'), 'Stop computer use is an item on the existing TARX menu');
record('application_menu_not_replaced', main.split('Menu.setApplicationMenu(').length === 2 && !main.includes('installComputerStop'), 'buildMenu remains the only application menu');

const stageSource = read('electron/scripts/stage-desktop-computer.cjs');
const builderConfig = read('electron-builder.config.js');
record('official_stage_contract', stageSource.includes('stageComputer') && stageSource.includes('stageComputerRuntime') && stageSource.includes("state: 'not_included'") && stageSource.includes('coreRoot') && stageSource.includes('coreSource') && stageSource.includes('runtimeRoot') && stageSource.includes('26.x.y'), 'official stage functions and the build-step spec are documented');
record('package_maps_staged_resources', builderConfig.includes('computerPayloadResources') && read('electron/scripts/computer-package.cjs').includes("to: 'computer'") && read('electron/scripts/computer-package.cjs').includes("to: 'computer-runtime'"), '1.2.0 extraResources target Resources/computer and Resources/computer-runtime');
record('bridge_annotates_blocked_status', read('electron/desktop-computer.js').includes('blockedComputerStatus('), 'status IPC keeps the attachment unavailable reason');

async function behavioral() {
  const { stageComputer, stageComputerRuntime } = { stageComputer: require('../electron/scripts/stage-computer.cjs').stageComputer, stageComputerRuntime: require('../electron/scripts/stage-computer-runtime.cjs').stageComputerRuntime };
  record('official_stage_exports', typeof stageComputer === 'function' && typeof stageComputerRuntime === 'function', 'stageComputer and stageComputerRuntime load');
  const { computerPayloadResources } = require('../electron/scripts/computer-package.cjs');
  const { USAGE, stageDesktopComputer } = require('../electron/scripts/stage-desktop-computer.cjs');
  const { createBundledComputerAttachment } = require('../electron/computer/computer-attachment.cjs');
  const { createComputerSession } = require('../electron/computer/computer-session.cjs');
  const { blockedComputerStatus } = require('../electron/computer-bridge-status.cjs');
  record('payload_inputs_documented', ['coreRoot', 'coreSource', 'adapterRoot', 'adapterFile', 'coreLicense', 'adapterLicense', 'runtimeRoot', 'runtimeLicense', 'sha256', 'licenseSha256', 'not_included', 'Resources/computer', 'Resources/computer-runtime'].every((token) => USAGE.includes(token) || stageSource.includes(token)), 'exact stage inputs stay in the stage script');
  const emptyPackage = fs.mkdtempSync(path.join(os.tmpdir(), 'tarx-computer-package-'));
  record('unstaged_payload_omitted', computerPayloadResources(emptyPackage).length === 0, 'no marker means no extraResources');
  const omitted = fs.mkdtempSync(path.join(os.tmpdir(), 'tarx-computer-omit-'));
  fs.rmSync(omitted, { recursive: true, force: true });
  const receipt = await stageDesktopComputer({ specification: {}, destination: omitted });
  record('omitted_payload_not_included', receipt.computer.state === 'not_included' && receipt.computerRuntime.state === 'not_included' && receipt.executionAuthorized === false && !fs.existsSync(path.join(omitted, 'computer')) && !fs.existsSync(path.join(omitted, 'computer-runtime')), JSON.stringify(receipt));
  const incomplete = fs.mkdtempSync(path.join(os.tmpdir(), 'tarx-computer-incomplete-'));
  let incompleteFailed = false;
  try {
    await stageDesktopComputer({ specification: { computer: { coreSource: 'nope' } }, destination: incomplete });
  } catch {
    incompleteFailed = true;
  }
  record('incomplete_payload_unpublished', incompleteFailed && !fs.existsSync(path.join(incomplete, 'computer-payload-receipt.json')), 'a requested incomplete section does not publish a receipt');
  const resourcesPath = fs.mkdtempSync(path.join(os.tmpdir(), 'tarx-computer-resources-'));
  const attachment = createBundledComputerAttachment({ resourcesPath, stateDirectory: resourcesPath, resolveScope: null });
  const attachmentState = await attachment.status();
  record('attachment_reports_runtime_unavailable', attachmentState.available === false && attachmentState.reason === 'computer_runtime_unavailable', JSON.stringify(attachmentState));
  const session = createComputerSession({
    loadCore: async () => { throw Error('computer_artifacts_unavailable'); },
    approve: async () => false,
    isAccessible: () => true,
    attachment,
  });
  const raw = await session.status();
  const surfaced = await blockedComputerStatus(raw, () => attachment.status());
  record('bridge_surfaces_blocked_runtime', raw.available === false && raw.unavailableReason == null && surfaced.available === false && surfaced.unavailableReason === 'computer_runtime_unavailable' && surfaced.state === 'idle', JSON.stringify({ raw, surfaced }));
  await session.close();
  for (const dir of [emptyPackage, omitted, incomplete, resourcesPath]) fs.rmSync(dir, { recursive: true, force: true });
}

behavioral().then(() => {
  const failed = checks.filter((check) => !check.pass);
  console.log(JSON.stringify({ ok: failed.length === 0, status: failed.length === 0 ? 'desktop_computer_bridge_green' : 'desktop_computer_bridge_red', checks, failed: failed.length }, null, 2));
  process.exit(failed.length === 0 ? 0 : 1);
}).catch((error) => {
  console.error(error);
  process.exit(1);
});
