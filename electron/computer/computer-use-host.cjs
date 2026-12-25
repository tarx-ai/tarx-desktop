'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomBytes } = require('node:crypto');

/** Pinned to tarx-ai/tarx-computer-use governed runtime contract. */
const CONTRACT_SHA = 'dede561d99c41b119940c8978a7be1366063da8c';
const ADAPTER_PIN = '1.0.2';
const MODEL_SLOT = 'tarx-local';
const SUPERCOMPUTER_SLOT = 'tarx/t-supercomputer';
const QUALIFIED_REF = /^@(s[0-9a-z]{4,40}):e([1-9][0-9]{0,6})$/;

const EMPTY_DIALOG = Object.freeze({ pending: false, observed: false });

function fail(error, extra = {}) {
  return { ok: false, error, delivered: false, ...extra };
}

function contentFreeTrace(record) {
  return {
    phase: record.phase,
    approval: record.approval ?? null,
    delivered: record.delivered === true,
    at: record.at,
  };
}

function handlesFromObservation(raw) {
  const map = new Map();
  if (!raw) return map;
  if (raw instanceof Map) {
    for (const [handle, ref] of raw.entries()) {
      if (Number.isInteger(handle) && typeof ref === 'string') map.set(handle, ref);
    }
    return map;
  }
  if (Array.isArray(raw)) {
    for (const row of raw) {
      if (row && Number.isInteger(row.handle) && typeof row.ref === 'string') map.set(row.handle, row.ref);
    }
    return map;
  }
  if (typeof raw === 'object') {
    for (const [key, ref] of Object.entries(raw)) {
      const handle = Number(key);
      if (Number.isInteger(handle) && typeof ref === 'string') map.set(handle, ref);
    }
  }
  return map;
}

function numberedHandles(map) {
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([handle, ref]) => ({ handle, ref }));
}

/** Match tarx-computer-use loop.ts: numeric target -> qualified ref from THIS observation. */
function resolveActionRef(action, handles) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) {
    return { ok: false, error: 'invalid_computer_use_step' };
  }
  const next = { ...action };
  if (next.command === 'press') return { ok: true, action: next };
  if (typeof next.ref === 'string' && QUALIFIED_REF.test(next.ref)) return { ok: true, action: next };
  if (Number.isInteger(next.target) && next.target > 0) {
    const ref = handles.get(next.target);
    if (typeof ref !== 'string' || !QUALIFIED_REF.test(ref)) {
      return { ok: false, error: 'computer_action_rejected' };
    }
    next.ref = ref;
    return { ok: true, action: next };
  }
  return { ok: false, error: 'computer_action_rejected' };
}

/**
 * Load the governed tarx-computer-use runtime when it is present on disk.
 * Missing files fail closed; this host never installs packages or grants OS permission.
 */
async function loadGovernedComputerUseRuntime({ resourcesPath, env = process.env } = {}) {
  const roots = [];
  if (typeof env.TARX_COMPUTER_USE_ROOT === 'string' && env.TARX_COMPUTER_USE_ROOT) {
    roots.push(env.TARX_COMPUTER_USE_ROOT);
  }
  if (typeof resourcesPath === 'string' && resourcesPath) {
    roots.push(path.join(resourcesPath, 'computer-use'));
  }
  for (const root of roots) {
    try {
      const dist = path.join(root, 'dist', 'src');
      const policy = await import(pathToFileURL(path.join(dist, 'policy.js')).href);
      const dialog = await import(pathToFileURL(path.join(dist, 'dialog.js')).href);
      const harness = await import(pathToFileURL(path.join(dist, 'harness-save.js')).href);
      const observeMod = await import(pathToFileURL(path.join(dist, 'observe.js')).href);
      if (typeof policy.denyAll !== 'function' || typeof policy.buildActionArgv !== 'function') continue;
      if (typeof dialog.detectDialog !== 'function' || typeof harness.isHarnessSaveDialog !== 'function') continue;
      if (typeof observeMod.renderObservation !== 'function') continue;
      let adapterMod = null;
      try { adapterMod = await import(pathToFileURL(path.join(dist, 'adapter.js')).href); } catch { adapterMod = null; }
      const ad = adapterMod?.AgentDesktop ? new adapterMod.AgentDesktop() : null;
      let latestSnapshot = null;
      return {
        contractSha: CONTRACT_SHA,
        policy,
        dialog,
        harness,
        adapter: ad,
        async status() {
          if (!ad) return { available: false, dialog: EMPTY_DIALOG };
          try {
            await ad.status();
            return { available: true, dialog: EMPTY_DIALOG };
          } catch {
            return { available: false, dialog: EMPTY_DIALOG };
          }
        },
        async observeDialog(app) {
          if (!ad || typeof app !== 'string' || !app) return EMPTY_DIALOG;
          try {
            const pending = await dialog.detectDialog(ad, app);
            if (!pending) return EMPTY_DIALOG;
            return {
              pending: true,
              observed: harness.isHarnessSaveDialog(pending) === true,
              title: pending.title,
            };
          } catch {
            return EMPTY_DIALOG;
          }
        },
        async observe(input = {}) {
          if (!ad) throw new Error('unavailable');
          if (typeof input.app !== 'string' || !input.app) throw new Error('invalid_computer_use_step');
          const snapshot = await ad.snapshot(input.app);
          latestSnapshot = snapshot;
          const obs = observeMod.renderObservation(snapshot);
          const pending = await this.observeDialog(input.app);
          return {
            snapshot,
            handles: Object.fromEntries(obs.handles),
            dialog: pending,
          };
        },
        async runStep(input, { signal } = {}) {
          if (signal?.aborted) {
            const error = new Error('cancelled');
            error.name = 'AbortError';
            throw error;
          }
          if (!ad) throw new Error('unavailable');
          const action = input?.action;
          if (!action || typeof action !== 'object') throw new Error('invalid_computer_use_step');
          if (typeof input.app !== 'string' || !input.app) throw new Error('invalid_computer_use_step');
          const snapshot = latestSnapshot && latestSnapshot.snapshot_id ? latestSnapshot : await ad.snapshot(input.app);
          const plan = policy.buildActionArgv(action, snapshot, input.app);
          if (!plan.ok) throw new Error('computer_action_rejected');
          if (plan.risk?.level === 'high' && input.confirmed !== true) throw new Error('permission_required');
          if (signal?.aborted) {
            const error = new Error('cancelled');
            error.name = 'AbortError';
            throw error;
          }
          await ad.act(plan.argv);
          latestSnapshot = null;
          return { delivered: true };
        },
        cancel() {
          latestSnapshot = null;
          try { ad?.cancel?.(); } catch {}
        },
      };
    } catch {
      continue;
    }
  }
  return null;
}

function createGovernedComputerUseHost({
  loadRuntime,
  isAccessible = () => false,
  confirm = async () => false,
  harnessRoot,
  now = Date.now,
} = {}) {
  if (typeof harnessRoot !== 'string' || !path.isAbsolute(harnessRoot)) {
    throw new Error('computer_use_harness_root_required');
  }
  fs.mkdirSync(harnessRoot, { recursive: true, mode: 0o700 });

  let inflight = null;
  let latestHandles = new Map();

  function clearObservation() {
    latestHandles = new Map();
  }

  async function resolveRuntime() {
    try {
      const runtime = typeof loadRuntime === 'function' ? await loadRuntime() : null;
      if (!runtime || typeof runtime.runStep !== 'function') return null;
      return runtime;
    } catch {
      return null;
    }
  }

  function writeTrace(record) {
    const file = path.join(harnessRoot, `${now()}-${randomBytes(4).toString('hex')}.json`);
    fs.writeFileSync(file, `${JSON.stringify(contentFreeTrace(record))}\n`, { mode: 0o600 });
    return file;
  }

  async function readDialog(runtime, app) {
    try {
      if (runtime && typeof runtime.observeDialog === 'function') {
        const dialog = await runtime.observeDialog(app);
        if (dialog && typeof dialog === 'object') {
          return {
            pending: dialog.pending === true,
            observed: dialog.observed === true,
            ...(typeof dialog.title === 'string' ? { title: dialog.title } : {}),
          };
        }
      }
      if (runtime && typeof runtime.status === 'function') {
        const snap = await runtime.status();
        if (snap?.dialog && typeof snap.dialog === 'object') {
          return {
            pending: snap.dialog.pending === true,
            observed: snap.dialog.observed === true,
            ...(typeof snap.dialog.title === 'string' ? { title: snap.dialog.title } : {}),
          };
        }
      }
    } catch {}
    return { ...EMPTY_DIALOG };
  }

  function baseStatus(fields) {
    return {
      enabled: false,
      accessibility: isAccessible() === true,
      harnessSaveTracePath: harnessRoot,
      model: MODEL_SLOT,
      planner: SUPERCOMPUTER_SLOT,
      contractSha: CONTRACT_SHA,
      adapterPin: ADAPTER_PIN,
      ...fields,
    };
  }

  async function runtimeReady(runtime) {
    if (!runtime) return { ok: false, error: 'unavailable' };
    if (typeof runtime.status === 'function') {
      try {
        const snap = await runtime.status();
        if (snap && snap.available === false) return { ok: false, error: 'unavailable' };
      } catch {
        return { ok: false, error: 'unavailable' };
      }
    }
    if (isAccessible() !== true) return { ok: false, error: 'permission_required' };
    return { ok: true };
  }

  async function status(input) {
    const runtime = await resolveRuntime();
    const dialog = await readDialog(runtime, input?.app);
    if (!runtime) {
      return baseStatus({
        available: false,
        state: 'unavailable',
        reason: 'unavailable',
        dialog,
      });
    }
    if (typeof runtime.status === 'function') {
      try {
        const snap = await runtime.status();
        if (snap && snap.available === false && isAccessible() === true) {
          return baseStatus({
            available: false,
            state: 'unavailable',
            reason: 'unavailable',
            dialog,
          });
        }
      } catch {
        return baseStatus({
          available: false,
          state: 'unavailable',
          reason: 'unavailable',
          dialog,
        });
      }
    }
    if (isAccessible() !== true) {
      return baseStatus({
        available: false,
        state: 'permission_required',
        reason: 'permission_required',
        dialog,
      });
    }
    return baseStatus({
      available: true,
      state: inflight ? 'running' : 'idle',
      reason: null,
      dialog,
    });
  }

  async function observe(input = {}) {
    const runtime = await resolveRuntime();
    const ready = await runtimeReady(runtime);
    if (!ready.ok) {
      clearObservation();
      return fail(ready.error);
    }
    if (typeof runtime.observe !== 'function') {
      clearObservation();
      return fail('unavailable');
    }
    try {
      const observed = await runtime.observe(input);
      latestHandles = handlesFromObservation(observed?.handles);
      const dialog = observed?.dialog && typeof observed.dialog === 'object'
        ? {
            pending: observed.dialog.pending === true,
            observed: observed.dialog.observed === true,
            ...(typeof observed.dialog.title === 'string' ? { title: observed.dialog.title } : {}),
          }
        : await readDialog(runtime, input?.app);
      writeTrace({ phase: 'observe', approval: null, delivered: false, at: now() });
      return {
        ok: true,
        handles: numberedHandles(latestHandles),
        dialog,
        model: MODEL_SLOT,
        contractSha: CONTRACT_SHA,
      };
    } catch (error) {
      clearObservation();
      const code = String(error?.message ?? '');
      if (code === 'unavailable' || code === 'permission_required' || code === 'invalid_computer_use_step') return fail(code);
      return fail('unavailable');
    }
  }

  async function runStep(input = {}) {
    const runtime = await resolveRuntime();
    const ready = await runtimeReady(runtime);
    if (!ready.ok) return fail(ready.error);
    if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('invalid_computer_use_step');
    if (inflight) return fail('computer_busy');

    let approved = false;
    try {
      approved = input.confirmed === true && (await confirm(input)) === true;
    } catch {
      approved = false;
    }
    if (!approved) {
      writeTrace({ phase: 'approval', approval: 'denied', delivered: false, at: now() });
      return fail('permission_required', { approval: 'denied' });
    }

    const resolved = resolveActionRef(input.action, latestHandles);
    if (!resolved.ok) {
      writeTrace({ phase: 'run-step', approval: 'granted', delivered: false, at: now() });
      return fail(resolved.error, { approval: 'granted' });
    }
    const stepInput = { ...input, action: resolved.action };

    const controller = new AbortController();
    inflight = controller;
    try {
      const value = await runtime.runStep(stepInput, { signal: controller.signal });
      if (controller.signal.aborted) {
        writeTrace({ phase: 'cancel', approval: 'granted', delivered: false, at: now() });
        return fail('cancelled', { approval: 'granted' });
      }
      writeTrace({ phase: 'run-step', approval: 'granted', delivered: value?.delivered === true, at: now() });
      return {
        ok: true,
        delivered: value?.delivered === true,
        approval: 'granted',
        model: MODEL_SLOT,
        contractSha: CONTRACT_SHA,
        value,
      };
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError' || error?.message === 'cancelled') {
        writeTrace({ phase: 'cancel', approval: 'granted', delivered: false, at: now() });
        return fail('cancelled', { approval: 'granted' });
      }
      const code = String(error?.message ?? '');
      writeTrace({ phase: 'run-step', approval: 'granted', delivered: false, at: now() });
      if (code === 'permission_required' || code === 'unavailable' || code === 'invalid_computer_use_step' || code === 'computer_action_rejected') {
        return fail(code, { approval: 'granted' });
      }
      return fail('unavailable', { approval: 'granted' });
    } finally {
      if (inflight === controller) inflight = null;
    }
  }

  async function cancel() {
    if (inflight) inflight.abort();
    clearObservation();
    const runtime = await resolveRuntime();
    try { runtime?.cancel?.(); } catch {}
    writeTrace({ phase: 'cancel', approval: null, delivered: false, at: now() });
    return { ok: true, state: 'cancelled' };
  }

  return { status, observe, runStep, cancel, harnessSaveTracePath: harnessRoot };
}

module.exports = {
  CONTRACT_SHA,
  ADAPTER_PIN,
  MODEL_SLOT,
  createGovernedComputerUseHost,
  loadGovernedComputerUseRuntime,
};
