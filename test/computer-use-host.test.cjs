'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createGovernedComputerUseHost, CONTRACT_SHA, ADAPTER_PIN } = require('../electron/computer/computer-use-host.cjs');
const { buildActionArgv } = require('./contract/policy.js');
const { renderObservation } = require('./contract/observe.js');

function tmpHarness() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tarx-cu-host-'));
}

function fixtureSnapshot() {
  return {
    snapshot_id: 's1234',
    tree: {
      ref_id: '@s1234:e1',
      role: 'button',
      name: 'Continue',
      available_actions: ['Click'],
      children: [],
    },
  };
}

function fakeRuntime(overrides = {}) {
  const calls = [];
  const snapshot = fixtureSnapshot();
  const runtime = {
    calls,
    snapshot,
    contractSha: CONTRACT_SHA,
    async status() {
      calls.push(['status']);
      return { available: true, dialog: { pending: false, observed: false } };
    },
    async observeDialog() {
      calls.push(['observeDialog']);
      return { pending: false, observed: false };
    },
    async observe(input) {
      calls.push(['observe', input]);
      const obs = renderObservation(snapshot);
      return {
        snapshot,
        text: obs.text,
        handles: Object.fromEntries(obs.handles),
        dialog: { pending: false, observed: false },
      };
    },
    async runStep(input, { signal } = {}) {
      calls.push(['runStep', input]);
      if (signal?.aborted) {
        const error = new Error('cancelled');
        error.name = 'AbortError';
        throw error;
      }
      const plan = buildActionArgv(input.action, snapshot, input.app);
      if (!plan.ok) {
        const error = new Error('computer_action_rejected');
        throw error;
      }
      return { delivered: true, argv: plan.argv, step: input };
    },
    cancel() {
      calls.push(['cancel']);
    },
    ...overrides,
  };
  return runtime;
}

describe('governed computer-use host', () => {
  it('fails closed as unavailable when the tarx-computer-use runtime is absent', async () => {
    const host = createGovernedComputerUseHost({
      loadRuntime: async () => null,
      isAccessible: () => true,
      confirm: async () => true,
      harnessRoot: tmpHarness(),
    });
    const status = await host.status();
    assert.equal(status.available, false);
    assert.equal(status.state, 'unavailable');
    assert.equal(status.reason, 'unavailable');
    assert.equal(status.enabled, false);
    const step = await host.runStep({ app: 'Notes', confirmed: true, action: { command: 'focus', target: 1 } });
    assert.equal(step.ok, false);
    assert.equal(step.error, 'unavailable');
    assert.equal(step.delivered, false);
  });

  it('fails closed as permission_required when OS accessibility is absent', async () => {
    const runtime = fakeRuntime();
    const host = createGovernedComputerUseHost({
      loadRuntime: async () => runtime,
      isAccessible: () => false,
      confirm: async () => true,
      harnessRoot: tmpHarness(),
    });
    const status = await host.status();
    assert.equal(status.available, false);
    assert.equal(status.state, 'permission_required');
    assert.equal(status.reason, 'permission_required');
    const step = await host.runStep({ app: 'Notes', confirmed: true, action: { command: 'focus', target: 1 } });
    assert.equal(step.ok, false);
    assert.equal(step.error, 'permission_required');
    assert.equal(runtime.calls.some((row) => row[0] === 'runStep'), false);
  });

  it('denies a step when explicit user confirmation is missing (default-off policy gate)', async () => {
    const runtime = fakeRuntime();
    const host = createGovernedComputerUseHost({
      loadRuntime: async () => runtime,
      isAccessible: () => true,
      confirm: async () => false,
      harnessRoot: tmpHarness(),
    });
    const status = await host.status();
    assert.equal(status.enabled, false);
    const denied = await host.runStep({ app: 'Notes', action: { command: 'click', target: 1 } });
    assert.equal(denied.ok, false);
    assert.equal(denied.error, 'permission_required');
    assert.equal(denied.approval, 'denied');
    assert.equal(runtime.calls.some((row) => row[0] === 'runStep'), false);
  });

  it('denies a high-risk step when the approval hook refuses', async () => {
    const runtime = fakeRuntime();
    const host = createGovernedComputerUseHost({
      loadRuntime: async () => runtime,
      isAccessible: () => true,
      confirm: async () => false,
      harnessRoot: tmpHarness(),
    });
    const denied = await host.runStep({
      app: 'Mail',
      confirmed: true,
      action: { command: 'click', target: 2 },
      risk: { level: 'high', category: 'send', why: 'sensitive target requires approval' },
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.approval, 'denied');
    assert.equal(runtime.calls.some((row) => row[0] === 'runStep'), false);
  });

  it('real buildActionArgv rejects a raw numeric target without a qualified ref', () => {
    const snapshot = fixtureSnapshot();
    const raw = buildActionArgv({ command: 'focus', target: 1 }, snapshot, 'Notes');
    assert.equal(raw.ok, false);
    assert.equal(raw.reason, 'malformed_ref');
    const resolved = buildActionArgv({ command: 'focus', target: 1, ref: '@s1234:e1' }, snapshot, 'Notes');
    assert.equal(resolved.ok, true);
    assert.deepEqual(resolved.argv, ['focus', '@s1234:e1']);
  });

  it('observe returns numbered handles and run-step resolves target 1 to a qualified ref', async () => {
    const runtime = fakeRuntime();
    const harnessRoot = tmpHarness();
    const host = createGovernedComputerUseHost({
      loadRuntime: async () => runtime,
      isAccessible: () => true,
      confirm: async () => true,
      harnessRoot,
    });
    const observed = await host.observe({ app: 'Notes' });
    assert.equal(observed.ok, true);
    assert.equal(Array.isArray(observed.handles), true);
    assert.equal(observed.handles[0].handle, 1);
    assert.equal(observed.handles[0].ref, '@s1234:e1');
    assert.equal(observed.dialog.pending, false);
    const result = await host.runStep({
      app: 'Notes',
      confirmed: true,
      action: { command: 'focus', target: 1 },
    });
    assert.equal(result.ok, true);
    assert.equal(result.delivered, true);
    assert.equal(result.approval, 'granted');
    const dispatched = runtime.calls.find((row) => row[0] === 'runStep');
    assert.equal(dispatched[1].action.ref, '@s1234:e1');
    assert.deepEqual(result.value.argv, ['focus', '@s1234:e1']);
    assert.equal(result.model, 'tarx-local');
    assert.equal(result.contractSha, CONTRACT_SHA);
    assert.equal(ADAPTER_PIN, '1.0.2');
    const traces = fs.readdirSync(harnessRoot).filter((name) => name.endsWith('.json'));
    assert.equal(traces.length > 0, true);
    const mode = fs.statSync(path.join(harnessRoot, traces[0])).mode & 0o777;
    assert.equal(mode, 0o600);
  });

  it('fails closed when run-step receives an unknown numeric handle', async () => {
    const runtime = fakeRuntime();
    const host = createGovernedComputerUseHost({
      loadRuntime: async () => runtime,
      isAccessible: () => true,
      confirm: async () => true,
      harnessRoot: tmpHarness(),
    });
    await host.observe({ app: 'Notes' });
    const result = await host.runStep({
      app: 'Notes',
      confirmed: true,
      action: { command: 'focus', target: 99 },
    });
    assert.equal(result.ok, false);
    assert.equal(result.error, 'computer_action_rejected');
    assert.equal(runtime.calls.some((row) => row[0] === 'runStep'), false);
  });

  it('accepts an already-qualified action.ref without a prior observe', async () => {
    const runtime = fakeRuntime();
    const host = createGovernedComputerUseHost({
      loadRuntime: async () => runtime,
      isAccessible: () => true,
      confirm: async () => true,
      harnessRoot: tmpHarness(),
    });
    const result = await host.runStep({
      app: 'Notes',
      confirmed: true,
      action: { command: 'focus', ref: '@s1234:e1' },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.value.argv, ['focus', '@s1234:e1']);
  });

  it('clears the handle map on cancel so a later numeric target fails closed', async () => {
    const runtime = fakeRuntime();
    const host = createGovernedComputerUseHost({
      loadRuntime: async () => runtime,
      isAccessible: () => true,
      confirm: async () => true,
      harnessRoot: tmpHarness(),
    });
    await host.observe({ app: 'Notes' });
    await host.cancel();
    const result = await host.runStep({
      app: 'Notes',
      confirmed: true,
      action: { command: 'focus', target: 1 },
    });
    assert.equal(result.ok, false);
    assert.equal(result.error, 'computer_action_rejected');
  });

  it('cancels an in-flight step and does not dispatch after cancel', async () => {
    let release;
    const started = new Promise((resolve) => { release = resolve; });
    const runtime = fakeRuntime({
      async runStep(input, { signal } = {}) {
        runtime.calls.push(['runStep', input]);
        release();
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 5000);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            const error = new Error('cancelled');
            error.name = 'AbortError';
            reject(error);
          }, { once: true });
        });
        return { delivered: true };
      },
    });
    const host = createGovernedComputerUseHost({
      loadRuntime: async () => runtime,
      isAccessible: () => true,
      confirm: async () => true,
      harnessRoot: tmpHarness(),
    });
    await host.observe({ app: 'Notes' });
    const pending = host.runStep({ app: 'Notes', confirmed: true, action: { command: 'focus', target: 1 } });
    await started;
    const cancelled = await host.cancel();
    assert.equal(cancelled.ok, true);
    assert.equal(cancelled.state, 'cancelled');
    const result = await pending;
    assert.equal(result.ok, false);
    assert.equal(result.error, 'cancelled');
    assert.equal(runtime.calls.some((row) => row[0] === 'cancel'), true);
  });

  it('reports dialog-observe status from the governed runtime', async () => {
    const runtime = fakeRuntime({
      async status() {
        return { available: true, dialog: { pending: true, observed: false, title: 'Save As' } };
      },
      async observeDialog() {
        return { pending: true, observed: false, title: 'Save As' };
      },
    });
    const host = createGovernedComputerUseHost({
      loadRuntime: async () => runtime,
      isAccessible: () => true,
      confirm: async () => true,
      harnessRoot: tmpHarness(),
    });
    const status = await host.status();
    assert.equal(status.available, true);
    assert.equal(status.dialog.pending, true);
    assert.equal(status.dialog.observed, false);
    assert.equal(typeof status.harnessSaveTracePath, 'string');
    assert.equal(status.harnessSaveTracePath.length > 0, true);
    assert.equal(status.model, 'tarx-local');
    assert.equal(status.contractSha, CONTRACT_SHA);
  });
});
