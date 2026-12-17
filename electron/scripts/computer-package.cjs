'use strict';

const fs = require('node:fs');
const path = require('node:path');

/** 1.2.0 electron-builder extraResources for the official staged payloads.
 * A missing marker is the not_included fallback: that directory is left out of
 * Contents/Resources, and the bridge reports computer_runtime_unavailable. */
const DEFAULT_PAYLOAD_ROOT = path.resolve(__dirname, '../../build/computer-payload');

function computerPayloadResources(root = DEFAULT_PAYLOAD_ROOT) {
  const resources = [];
  const computer = path.join(root, 'computer');
  const runtime = path.join(root, 'computer-runtime');
  if (fs.existsSync(path.join(computer, 'manifest.json'))) {
    resources.push({ from: computer, to: 'computer', filter: ['**/*'] });
  }
  if (fs.existsSync(path.join(runtime, 'bundle-receipt.json'))) {
    resources.push({ from: runtime, to: 'computer-runtime', filter: ['**/*'] });
  }
  return resources;
}

module.exports = { DEFAULT_PAYLOAD_ROOT, computerPayloadResources };
