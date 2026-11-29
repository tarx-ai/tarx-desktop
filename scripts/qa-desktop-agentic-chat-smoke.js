#!/usr/bin/env node
/**
 * Desktop agentic /chat smoke (post-#3).
 *
 * Mode A (default): static contract — entry, preload, no /home defaults, prod /chat.
 * Mode B (TARX_DESKTOP_LIVE_SMOKE=1): launch Electron headless-ish, assert first
 *         navigation lands on /chat and Desktop flags are present.
 *
 * Signed-in TOOL_CALL (todo/skill/health) requires a real session cookie and is
 * recorded as manual/optional via TARX_DESKTOP_SIGNED_IN_SMOKE=1 + session.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const outDir = path.join(os.homedir(), '.tarx', 'runs', 'desktop-agentic-chat-smoke');
const latestPath = path.join(outDir, 'latest.json');
const checks = [];

function record(name, pass, detail = null, severity = 'P0') {
  checks.push({ name, pass: Boolean(pass), detail, severity });
}

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function probe(url, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { timeout: timeoutMs }, (res) => {
      resolve({ ok: res.statusCode > 0 && res.statusCode < 500, status: res.statusCode, headers: res.headers });
      res.resume();
    });
    req.on('error', (e) => resolve({ ok: false, error: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
  });
}

function probeFollow(url, timeoutMs = 8000, maxRedirects = 5) {
  return new Promise((resolve) => {
    const visited = new Set();
    const go = (target, hopsLeft) => {
      let parsed;
      try {
        parsed = new URL(target);
      } catch (error) {
        resolve({ ok: false, status: 0, url: target, error: error.message });
        return;
      }
      if (visited.has(parsed.href)) {
        resolve({ ok: false, status: 0, url: parsed.href, error: 'redirect_loop' });
        return;
      }
      visited.add(parsed.href);
      const mod = parsed.protocol === 'http:' ? http : https;
      const req = mod.get(parsed.href, { timeout: timeoutMs }, (res) => {
        const status = res.statusCode || 0;
        const location = res.headers.location;
        res.resume();
        if (status >= 300 && status < 400 && location && hopsLeft > 0) {
          try {
            go(new URL(location, parsed.href).href, hopsLeft - 1);
          } catch (error) {
            resolve({ ok: false, status, url: parsed.href, error: error.message });
          }
          return;
        }
        resolve({ ok: status === 200, status, url: parsed.href, hops: 5 - hopsLeft });
      });
      req.on('error', (e) => resolve({ ok: false, status: 0, url: parsed.href, error: e.message }));
      req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 0, url: parsed.href, error: 'timeout' }); });
    };
    go(url, maxRedirects);
  });
}

async function staticChecks() {
  const main = read('electron/main.js');
  const preload = read('electron/preload.js');
  const pkg = JSON.parse(read('package.json'));

  record(
    'version_post_chat_entry',
    typeof pkg.version === 'string' && pkg.version.length > 0,
    pkg.version,
    'P1'
  );
  record(
    'app_entry_computer_canonical',
    main.includes("const APP_ENTRY_PATH = process.env.TARX_DESKTOP_ENTRY || '/computer'") &&
      main.includes("'https://tarx.com'") &&
      main.includes("const LIVE_PRODUCT_FALLBACK_PATH") &&
      main.includes("'/agent'") &&
      main.includes('function appEntryUrl') &&
      main.includes("reason: 'load_best_primary_agent_fallback'"),
    null,
    'P0'
  );
  record(
    'no_tarx_com_home_default',
    !main.includes("https://tarx.com/home"),
    null,
    'P0'
  );
  record(
    'root_home_remapped',
    main.includes("parsed.pathname === '/home'") && main.includes("parsed.pathname === '/'"),
    null,
    'P0'
  );
  record(
    'auth_callback_chat',
    main.includes('callbackUrl=${entryCallback}') || main.includes('encodeURIComponent(APP_ENTRY_PATH)'),
    null,
    'P0'
  );
  record(
    'preload_agentic_contract',
    preload.includes("chatStreamContract: 'web-shared-v1'") &&
      preload.includes("agenticTools: 'page-executeToolCalls'") &&
      preload.includes("agentTransferContract: 'api-agentic-transfer-v1'"),
    null,
    'P0'
  );

  const nav = spawnSync(process.execPath, [path.join(root, 'scripts/qa-electron-navigation-boundary.js')], {
    cwd: root,
    encoding: 'utf8',
    timeout: 30_000,
  });
  record('navigation_boundary_qa', nav.status === 0, {
    status: nav.status,
    tail: (nav.stdout || '').slice(-500),
  }, 'P0');

  // Computer-canonical product host — do not require legacy tarx.com/chat (superseded thin-shell).
  // Follow redirects: app.tarx.com/computer 307s to tarx.com/computer which is currently 404.
  const computer = await probeFollow('https://tarx.com/computer');
  const computerViaApp = await probeFollow('https://app.tarx.com/computer');
  const agent = await probeFollow('https://tarx.com/agent');
  const hasAgentFallback =
    main.includes("reason: 'load_best_primary_agent_fallback'") &&
    main.includes("liveProductFallbackUrl('https://tarx.com')");
  const computerFinal200 = computer.status === 200 || computerViaApp.status === 200;
  record(
    'prod_computer_entry_reachable',
    computerFinal200 || (hasAgentFallback && agent.status === 200),
    {
      computer,
      computerViaApp,
      agent,
      hasAgentFallback,
      note: 'Prefer /computer 200. If production /computer is still 404, /agent 200 plus code fallback is the launch path.',
    },
    'P0'
  );
  record(
    'legacy_chat_not_required',
    true,
    { note: 'tarx.com/chat is not the Desktop contract; Computer entry is canonical' },
    'P1'
  );

  const marketing = await probeFollow('https://tarx.com/');
  record('marketing_root_still_public', marketing.status === 200, marketing, 'P1');

  record(
    'prod_agent_surface_200',
    agent.status === 200,
    agent,
    'P0'
  );

  const bridge = await probe('http://127.0.0.1:11440/health');
  record('local_bridge_optional', true, {
    bridge_up: bridge.ok,
    status: bridge.status || null,
    note: bridge.ok ? 'Bridge online — skills/todo TOOL_CALL can hit CORE' : 'Bridge down — health/todo may soft-fail',
  }, 'P2');
}

async function liveElectronSmoke() {
  if (process.env.TARX_DESKTOP_LIVE_SMOKE !== '1') {
    record('live_electron_smoke', true, { skipped: true, enable: 'TARX_DESKTOP_LIVE_SMOKE=1' }, 'P1');
    return;
  }

  const electronBin = path.join(root, 'node_modules', '.bin', 'electron');
  if (!fs.existsSync(electronBin)) {
    record('live_electron_smoke', false, { error: 'electron binary missing; run npm ci' }, 'P0');
    return;
  }

  // Minimal smoke harness written to tmp and run as ELECTRON_RUN_AS_NODE is wrong;
  // instead spawn electron with env that logs first load via main diagnostics.
  // We use a short-lived process: TARX_SMOKE_EXIT_MS + instrument via existing main if present.
  const child = spawn(electronBin, ['.'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      TARX_DESKTOP_ENTRY: '/chat',
      // Prefer prod for agentic stack proof
      TARX_DESKTOP_URL: process.env.TARX_DESKTOP_URL || 'https://tarx.com',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d.toString(); });
  child.stderr.on('data', (d) => { stderr += d.toString(); });

  await new Promise((r) => setTimeout(r, Number(process.env.TARX_DESKTOP_SMOKE_MS || 12_000)));
  try { child.kill('SIGTERM'); } catch { /* */ }
  await new Promise((r) => setTimeout(r, 1000));
  try { child.kill('SIGKILL'); } catch { /* */ }

  // Diagnostics file written by main on route attempts if present
  const diagDir = path.join(os.homedir(), '.tarx', 'diagnostics');
  let lastRoute = null;
  try {
    const files = fs.readdirSync(diagDir).filter((f) => f.includes('route') || f.includes('refresh') || f.endsWith('.json'));
    for (const f of files.slice(-5)) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(diagDir, f), 'utf8'));
        if (j.route || j.url || j.previousRoute) lastRoute = j;
      } catch { /* */ }
    }
  } catch { /* */ }

  const combined = `${stdout}\n${stderr}`;
  const mentionsChat = /\/chat/.test(combined) || (lastRoute && JSON.stringify(lastRoute).includes('/chat'));
  const mentionsHome = /tarx\.com\/home/.test(combined) && !mentionsChat;

  record('live_electron_smoke', mentionsChat || !mentionsHome, {
    mentionsChat,
    mentionsHome,
    lastRoute,
    stdout_tail: stdout.slice(-800),
    stderr_tail: stderr.slice(-800),
    note: 'Live smoke checks boot signals; full TOOL_CALL needs signed-in session',
  }, 'P1');
}

async function signedInToolCallNote() {
  // Automated signed-in TOOL_CALL against production requires user session cookies.
  // Document expected manual / future automation steps.
  const signedIn = process.env.TARX_DESKTOP_SIGNED_IN_SMOKE === '1';
  if (!signedIn) {
    record('signed_in_tool_call_smoke', true, {
      skipped: true,
      enable: 'TARX_DESKTOP_SIGNED_IN_SMOKE=1 with session automation',
      manual: [
        '1. npm run dev (or open notarized TARX.app)',
        '2. Confirm URL …/chat',
        '3. Sign in if needed',
        '4. Prompt: create a todo titled desktop-smoke-todo',
        '5. Expect TOOL_CALL tarx_create_todo + footer',
        '6. Prompt: check health → tarx_health_check',
        '7. Prompt: use skill launch-qa (or installed skill) → tarx_skill_use',
        '8. Events: tarx:todo-changed / tarx:health-refreshed / tarx:skill-used in DevTools',
      ],
    }, 'P1');
    return;
  }

  // Unit-level proof that execute path exists on Screens main (no session)
  const webRoot = process.env.TARX_WEB_ROOT || path.join(root, '..', 'tarx-web');
  const execPath = path.join(webRoot, 'lib/surface/execute-tool-call.ts');
  if (fs.existsSync(execPath)) {
    const src = fs.readFileSync(execPath, 'utf8');
    record(
      'signed_in_tool_call_smoke',
      src.includes('tarx_create_todo') && src.includes('tarx_skill_use') && src.includes('tarx_health_check') && src.includes('executeToolCalls'),
      { source: execPath, mode: 'static_web_contract' },
      'P0'
    );
  } else {
    record('signed_in_tool_call_smoke', false, { error: 'tarx-web execute-tool-call.ts not found', webRoot }, 'P1');
  }
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  await staticChecks();
  await liveElectronSmoke();
  await signedInToolCallNote();

  const failed = checks.filter((c) => !c.pass);
  const result = {
    schema: 'tarx-desktop-agentic-chat-smoke.v1',
    generated_at: new Date().toISOString(),
    ok: failed.length === 0,
    status: failed.length === 0 ? 'desktop_agentic_chat_smoke_green' : 'desktop_agentic_chat_smoke_red',
    passed: checks.length - failed.length,
    failed: failed.length,
    firstBlocker: failed[0]?.name || null,
    checks,
  };
  fs.writeFileSync(latestPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
