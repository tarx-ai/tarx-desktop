#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const repo = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(repo, 'electron', 'main.js'), 'utf8');
const outDir = '/Users/master/.tarx/runs/voice-evidence-panel';
fs.mkdirSync(outDir, { recursive: true });

const evidencePaths = {
  inventory: '/Users/master/.tarx/runs/voice-input-inventory/latest.json',
  doctor: '/Users/master/.tarx/runs/voice-input-doctor/latest.json',
  nativeStt: '/Users/master/.tarx/runs/voice-native-stt/latest.json',
  liveCalibration: '/Users/master/.tarx/runs/voice-live-calibration/latest.json',
  manualLoop: '/Users/master/.tarx/runs/voice-manual-loop/latest.json',
  mediaDevicesProductCapture: '/Users/master/.tarx/runs/voice-mediadevices-product-capture/latest.json',
  deviceReadiness: '/Users/master/.tarx/runs/voice-device-readiness/latest.json',
  mediaDevicesSpike: '/Users/master/.tarx/runs/voice-mediadevices-spike/latest.json',
  pipecatSpike: '/Users/master/.tarx/runs/voice-pipecat-spike/latest.json',
  ttsPlayback: '/Users/master/.tarx/runs/voice-tts-playback/latest.json',
  primeReadiness: '/Users/master/.tarx/runs/voice-prime-readiness/latest.json',
};

function readJson(file) {
  try {
    return { file, ok: true, json: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (error) {
    return { file, ok: false, error: error.message, json: null };
  }
}

function record(checks, name, pass, detail = null) {
  checks.push({ name, pass: Boolean(pass), detail });
}

const checks = [];
record(checks, 'evidence_ipc_handler_exists', main.includes("ipcMain.handle('tarx:voice-prime-evidence'"), null);
record(checks, 'evidence_paths_declared', Object.values(evidencePaths).every((file) => main.includes(file)), evidencePaths);
record(checks, 'legacy_dom_panel_not_injected', !main.includes('tarx-native-voice-panel') && !main.includes('tarx-native-voice-evidence'), null);
record(checks, 'missing_evidence_fallback', main.includes('missing: true') && main.includes('json: null'), null);
record(checks, 'wav_path_recorded', main.includes('wavPath:'), null);
record(checks, 'audio_stats_recorded', main.includes('audioStats'), null);
record(checks, 'transcript_recorded', main.includes('rawTranscript'), null);
record(checks, 'first_blocker_recorded', main.includes('firstBlocker'), null);
record(checks, 'operator_action_in_snapshot', main.includes('operatorAction:'), null);
record(checks, 'selected_device_in_snapshot', main.includes('selectedDevice,'), null);
record(checks, 'live_calibration_evidence_declared', main.includes('liveCalibration:'), null);
record(checks, 'mediadevices_product_capture_declared', main.includes('mediaDevicesProductCapture:'), null);
record(checks, 'device_readiness_declared', main.includes('deviceReadiness:'), null);
record(checks, 'mediadevices_spike_declared', main.includes('mediaDevicesSpike:'), null);
record(checks, 'pipecat_spike_declared', main.includes('pipecatSpike:'), null);
record(checks, 'test_microphone_writes_evidence', main.includes('writeVoicePanelTestEvidence') && main.includes('electron_panel_manual_single_attempt'), null);
record(checks, 'evidence_json_paths_declared', main.includes('evidencePath:'), null);
record(checks, 'bridge_and_tts_readiness_in_snapshot', main.includes('bridgeCaptureContract') && main.includes('ttsHealth') && main.includes('danielApproved: false'), null);

const latest = Object.fromEntries(Object.entries(evidencePaths).map(([key, file]) => [key, readJson(file)]));
const failed = checks.filter((check) => !check.pass);
const result = {
  schema: 'tarx-voice-evidence-panel-qa.v1',
  ts: new Date().toISOString(),
  ok: failed.length === 0,
  status: failed.length === 0 ? 'voice_evidence_panel_green' : 'voice_evidence_panel_red',
  firstBlocker: failed[0]?.name || null,
  checks,
  latestEvidence: Object.fromEntries(Object.entries(latest).map(([key, entry]) => [key, {
    file: entry.file,
    ok: entry.ok,
    status: entry.json?.status || null,
    firstBlocker: entry.json?.firstBlocker || null,
  }])),
};

fs.writeFileSync(path.join(outDir, 'latest.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
process.exitCode = result.ok ? 0 : 1;
