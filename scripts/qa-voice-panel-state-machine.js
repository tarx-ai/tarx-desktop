#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const repo = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(repo, 'electron', 'main.js'), 'utf8');
const preload = fs.readFileSync(path.join(repo, 'electron', 'preload.js'), 'utf8');
const outDir = '/Users/master/.tarx/runs/voice-panel-state-machine';
fs.mkdirSync(outDir, { recursive: true });

const requiredStates = [
  'idle',
  'inventory_loading',
  'no_input_devices',
  'input_selected',
  'capture_running',
  'capture_complete',
  'capture_silent',
  'capture_no_level',
  'capture_non_silent',
  'stt_route_green',
  'stt_route_failed',
  'stt_transcript_mismatch',
  'stt_green',
  'bridge_contracts_missing',
  'tts_missing',
  'internal_loop_ready',
  'blocked_needs_mic_fix',
  'permission_needed',
  'device_lost',
  'device_changed',
  'manual_loop_green',
  'tts_failed',
  'playback_failed',
];

function record(checks, name, pass, detail = null) {
  checks.push({ name, pass: Boolean(pass), detail });
}

const checks = [];
for (const state of requiredStates) {
  record(checks, `state.${state}.declared`, main.includes(`'${state}'`) || main.includes(`"${state}"`), state);
}
record(checks, 'legacy_voice_widget_not_injected', !main.includes('tarx-native-voice-cta') && !main.includes('tarx-native-voice-panel') && !main.includes('findComposerMount') && !main.includes('mountVoiceButton'), null);
record(checks, 'traffic_lights_centered_in_56px_header', main.includes('trafficLightPosition: { x: 16, y: 20 }') && main.includes('height: 56px') && main.includes('padding-top: 0 !important') && main.includes('-webkit-app-region: no-drag'), null);
record(checks, 'microphone_test_ipc_remains', main.includes("ipcMain.handle('tarx:voice-test-microphone'") && main.includes('runVoicePanelMicrophoneTest'), null);
record(checks, 'manual_voice_ipc_flag_gated', main.includes("ipcMain.handle('tarx:voice-manual-internal-ask'") && main.includes('manual_voice_internal_feature_flag_required') && main.includes('TARX_VOICE_MANUAL_INTERNAL'), null);
record(checks, 'mediadevices_product_path_primary', main.includes('runMediaDevicesProductCapture') && preload.includes('captureManualTurn') && preload.includes('tarx:voice-mediadevices-product-capture'), null);
record(checks, 'native_capture_fallback_internal_only', main.includes("nativeCaptureRole: 'qa_fallback_diagnostic_only'") && main.includes("ipcMain.handle('tarx:voice-native-capture-start'"), null);
record(checks, 'mediadevices_spike_internal_flagged', main.includes("ipcMain.handle('tarx:voice-mediadevices-spike-evidence'") && main.includes('TARX_VOICE_MEDIADEVICES_INTERNAL_disabled') && main.includes('TARX_VOICE_MEDIADEVICES_INTERNAL'), null);
record(checks, 'pipecat_spike_internal_flagged', main.includes("ipcMain.handle('tarx:voice-pipecat-spike-run'") && main.includes('TARX_VOICE_PIPECAT_INTERNAL_disabled') && preload.includes('runPipecatSpike'), null);
record(checks, 'bluetooth_settings_ipc_remains', main.includes('tarx:voice-open-bluetooth-settings'), null);
record(checks, 'supercomputer_off_in_route_truth', main.includes("supercomputer: 'Off'") && main.includes('supercomputerUsed: false'), null);
record(checks, 'browser_fallback_off_in_route_truth', main.includes("browserFallback: 'Off'") && main.includes('browserFallbackUsed: false'), null);
record(checks, 'preload_exposes_prime_evidence', preload.includes('getPrimeEvidence') && preload.includes('tarx:voice-prime-evidence'), null);
record(checks, 'no_production_voice_claim', !/production voice ready/i.test(main), null);

const failed = checks.filter((check) => !check.pass);
const result = {
  schema: 'tarx-voice-panel-state-machine-qa.v1',
  ts: new Date().toISOString(),
  ok: failed.length === 0,
  status: failed.length === 0 ? 'voice_panel_state_machine_green' : 'voice_panel_state_machine_red',
  firstBlocker: failed[0]?.name || null,
  requiredStates,
  checks,
  guardrails: {
    supercomputerEnabled: false,
    browserFallbackEnabledByQa: false,
    productionVoiceReadyClaim: false,
  },
};

fs.writeFileSync(path.join(outDir, 'latest.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
process.exitCode = result.ok ? 0 : 1;
