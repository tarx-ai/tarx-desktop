'use strict';

// Official TARX desktop computer host wiring, adapted from
// tarx-agent-ux desktop/src/application.cjs. The modules under ./computer are
// the official fresh-desktop modules. Payload staging calls the official
// stageComputer / stageComputerRuntime scripts and does not invent a runtime.
// Nothing here invents a computer API: installComputerIPC owns the 'tarx:computer'
// handler and the desktopStatus/status contract; missing bundled computer
// artifacts surface as the modules' own computer_unavailable errors.
// Resources/computer and Resources/computer-runtime are optional. When the
// official stage step omitted them, status carries computer_runtime_unavailable.

const path = require('path');
const { WebContentsView } = require('electron');
const { blockedComputerStatus } = require('./computer-bridge-status.cjs');
const { installComputerIPC } = require('./computer/computer-ipc.cjs');
const { loadBundledComputerCore } = require('./computer/computer-core.cjs');
const { createBundledComputerAttachment } = require('./computer/computer-attachment.cjs');
const { createNativeScopeProducer } = require('./computer/computer-scope.cjs');
const { createToolRunJournal, deliveryTrace } = require('./computer/tool-run-journal.cjs');
const { createNativeTaskConsent } = require('./computer/computer-permission.cjs');
const { createGovernedComputerUseHost, loadGovernedComputerUseRuntime } = require('./computer/computer-use-host.cjs');

function computerIpc(ipcMain, attachment) {
  return {
    handle(channel, listener) {
      if (channel !== 'tarx:computer') return ipcMain.handle(channel, listener);
      return ipcMain.handle(channel, async (event, method, input) => {
        const result = await listener(event, method, input);
        if (method !== 'status' || !result || result.ok !== true) return result;
        const value = await blockedComputerStatus(result.value, () => attachment.status());
        return value === result.value ? result : { ...result, value };
      });
    },
    removeHandler(channel) {
      return ipcMain.removeHandler(channel);
    },
  };
}

function installDesktopComputer({ app, window, entry, productUrl, ipcMain, dialog, systemPreferences, resourcesPath = process.resourcesPath }) {
  const toolRun = createToolRunJournal({
    directory: path.join(app.getPath('userData'), 'diagnostics'),
    submit: app.isPackaged
      ? event => window.webContents.session.fetch(new URL('/api/tool-run', productUrl).href, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event),
          redirect: 'error', signal: AbortSignal.timeout(3500),
        })
      : undefined,
  });
  toolRun({ phase: 'host_start', status: 'completed' });

  let coreLoading = null;
  const sharedCore = () => (coreLoading ??= Promise.resolve()
    .then(() => loadBundledComputerCore(resourcesPath))
    .catch(error => { coreLoading = null; throw error; }));

  const inventoryApp = path.basename(process.execPath);
  const computerState = path.join(app.getPath('home'), '.tarx', 'state', 'eve');

  const taskConsent = createNativeTaskConsent({
    WebContentsView,
    parent: window,
    onDismiss: ({ requestId, reason }) => toolRun({ phase: 'consent', status: 'failed', failure: reason, traceId: deliveryTrace(requestId) }),
    onPermission: state => { if (!window.isDestroyed()) window.webContents.send('tarx:computer-permission', state); },
    listWindows: async () => {
      const core = await sharedCore();
      const raw = await core.ad.listWindows(inventoryApp);
      const rows = Array.isArray(raw) ? raw : raw?.windows ?? [];
      return rows
        .filter(row => row?.pid === process.pid && typeof row.app_name === 'string' && /^w-[0-9]+$/.test(row.id) && typeof row.title === 'string' && row.title.length <= 2000 && row.visible !== false)
        .map(row => ({ app: row.app_name, id: row.id, pid: row.pid, title: row.title }));
    },
  });

  const resolveScope = createNativeScopeProducer({
    resourcesPath,
    loadCore: sharedCore,
    requiredRoute: 'supercomputer',
    inventoryApp,
    inventoryPID: process.pid,
    async selectWindow(windows, request, { signal } = {}) {
      if (taskConsent.active) return taskConsent.selectWindow(windows, request, { signal });
      throw Error('native_conversation_required');
    },
    async confirmPlan(plan, { signal } = {}) {
      if (taskConsent.active) return taskConsent.confirmPlan(plan, { signal });
      throw Error('native_conversation_required');
    },
  });

  // Browser-origin tasks (official flow): start outside the renderer transcript,
  // reserve a visible native slot for the consent view, then hand off to plan().
  const reviewBrowserTask = async (request, signal, plan) => {
    if (signal.aborted || window.isDestroyed() || !window.isVisible() || window.isMinimized() ||
        (process.platform === 'darwin' && systemPreferences?.isTrustedAccessibilityClient(false) !== true)) return null;
    const page = new URL(window.webContents.getURL());
    if (page.origin !== new URL(entry).origin || page.pathname !== '/agent') return null;
    taskConsent.begin({ requestId: request.request_id, goal: request.goal, channelId: request.channel_id, agentId: request.agent_id, source: 'browser' });
    try {
      const approval = taskConsent.approve({ kind: 'pairing', signal });
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const meta = taskConsent.permission;
        if (meta) {
          const box = window.getContentBounds();
          const width = Math.min(540, Math.max(240, box.width - 24));
          const x = Math.max(12, Math.round((box.width - width) / 2));
          const y = Math.max(96, Math.round((box.height - meta.height) / 2));
          taskConsent.layout({ requestId: meta.requestId, stageId: meta.stageId, visible: true, bounds: { x, y, width, height: meta.height }, theme: 'light' });
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      if (!await approval) return null;
      return await plan();
    } finally { taskConsent.end(); }
  };

  const attachment = createBundledComputerAttachment({
    resourcesPath,
    toolRun,
    stateDirectory: computerState,
    resolveScope,
    ...(app.isPackaged ? { reviewBrowserTask } : {}),
  });

  const computerUse = createGovernedComputerUseHost({
    loadRuntime: () => loadGovernedComputerUseRuntime({ resourcesPath }),
    isAccessible: () => process.platform !== 'darwin' || systemPreferences?.isTrustedAccessibilityClient(false) === true,
    harnessRoot: path.join(app.getPath('home'), '.tarx', 'computer-use'),
    confirm: async () => {
      if (!dialog?.showMessageBox || window.isDestroyed()) return false;
      const choice = await dialog.showMessageBox(window, {
        type: 'question',
        buttons: ['Cancel', 'Allow this step'],
        defaultId: 0,
        cancelId: 0,
        message: 'Allow this computer-use step?',
        detail: 'TARX will not act on the desktop unless you confirm this step.',
      });
      return choice?.response === 1;
    },
  });

  const computer = installComputerIPC({
    ipcMain: computerIpc(ipcMain, attachment), window, entry, dialog, systemPreferences, taskConsent,
    version: app.isPackaged ? app.getVersion?.() ?? null : null,
    loadCore: sharedCore,
    toolRun,
    attachment,
    computerUse,
    onChange: state => { if (!window.isDestroyed()) window.webContents.send('tarx:computer-state', state); },
  });
  if (app.isPackaged) void attachment.startBridge?.().catch(() => {});
  window.once('closed', () => { void computer.dispose().catch(() => {}); });
  return computer;
}

module.exports = { installDesktopComputer };
