'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { stageComputer } = require('./stage-computer.cjs');
const { stageComputerRuntime } = require('./stage-computer-runtime.cjs');

/** Official computer + computer-runtime staging for the 1.2.0 package.
 * Calls stageComputer and stageComputerRuntime. Does not build or invent a runtime.
 * This repo does not contain the core, CLI, or Node artifacts.
 *
 * Build step:
 *   node electron/scripts/stage-desktop-computer.cjs \
 *     --spec /absolute/computer-payload-spec.json \
 *     [--output /absolute/build/computer-payload]
 *
 * Default --output is build/computer-payload (gitignored). electron-builder.config.js
 * copies a directory into the app only after the official marker exists:
 *   <output>/computer/manifest.json         -> Contents/Resources/computer
 *   <output>/computer-runtime/bundle-receipt.json -> Contents/Resources/computer-runtime
 *
 * Spec (either section may be omitted; omission is the official not_included fallback
 * and publishes no payload directory). A present section is passed through unchanged:
 * {
 *   "computer": {
 *     "coreRoot": "/absolute/core",
 *     "coreSource": "<40-hex-commit>",
 *     "adapterRoot": "/absolute/adapter",
 *     "adapterFile": "agent-desktop",
 *     "coreLicense": "LICENSE",
 *     "adapterLicense": "LICENSE"
 *   },
 *   "computerRuntime": {
 *     "runtimeRoot": "/absolute/approved-cli-runtime",
 *     "source": "<40-hex-cli-commit>",
 *     "runtimeLicense": "LICENSE.redistribution",
 *     "node": {
 *       "root": "/absolute/approved-node-artifacts",
 *       "file": "bin/node",
 *       "sha256": "<64-hex>",
 *       "licenseFile": "LICENSE",
 *       "licenseSha256": "<64-hex>",
 *       "version": "26.x.y",
 *       "platform": "darwin",
 *       "arch": "arm64"
 *     }
 *   }
 * }
 * Optional computerRuntime.planner is the official planner declaration
 * ({ "route": "supercomputer" } or { artifactId, baseURL, model }).
 * A requested but incomplete section throws and does not publish computer-payload-receipt.json.
 */
const USAGE = `node electron/scripts/stage-desktop-computer.cjs --spec /absolute/computer-payload-spec.json [--output /absolute/build/computer-payload]
computer: coreRoot, coreSource (40-hex), adapterRoot, adapterFile, coreLicense, adapterLicense
computerRuntime: runtimeRoot, source (40-hex), runtimeLicense, node.root, node.file, node.sha256, node.licenseFile, node.licenseSha256, node.version (26.x.y), node.platform, node.arch
Omit computer and/or computerRuntime for the official not_included fallback. No runtime is synthesized.
Staged markers bundle as Resources/computer (manifest.json) and Resources/computer-runtime (bundle-receipt.json).
`;

const DEFAULT_OUTPUT = path.resolve(__dirname, '../../build/computer-payload');

function object(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

async function stageDesktopComputer({ specification, destination }) {
  if (!object(specification)) throw Error('Invalid computer payload specification');
  if (typeof destination !== 'string' || !path.isAbsolute(destination)) throw Error('Computer payload output must be absolute');
  await fs.mkdir(destination, { recursive: true });
  const computer = specification.computer
    ? await stageComputer({ ...specification.computer, destination: path.join(destination, 'computer') })
    : null;
  const computerRuntime = specification.computerRuntime
    ? await stageComputerRuntime({ ...specification.computerRuntime, destination: path.join(destination, 'computer-runtime') })
    : null;
  const receipt = {
    version: 1,
    computer: computer
      ? { state: 'staged', source: computer.source, files: computer.files, bytes: computer.bytes }
      : { state: 'not_included' },
    computerRuntime: computerRuntime
      ? { state: 'staged', source: computerRuntime.receipt.source, files: computerRuntime.receipt.files.length, bytes: computerRuntime.receipt.totalBytes }
      : { state: 'not_included' },
    executionAuthorized: false,
  };
  await fs.writeFile(path.join(destination, 'computer-payload-receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  return receipt;
}

async function main(args) {
  const names = new Map([['--spec', 'spec'], ['--output', 'destination']]);
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = names.get(args[i]);
    if (!name || values[name] || !args[i + 1] || args[i + 1].startsWith('--')) throw Error('Invalid computer payload arguments');
    values[name] = args[i + 1];
  }
  if (!values.spec) throw Error('Computer payload spec is required');
  const destination = values.destination ? path.resolve(values.destination) : DEFAULT_OUTPUT;
  const specification = JSON.parse(await fs.readFile(values.spec, 'utf8'));
  const receipt = await stageDesktopComputer({ specification, destination });
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
  return receipt;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error?.message || 'Desktop computer payload staging failed.'}\n${USAGE}`);
    process.exitCode = 1;
  });
}

module.exports = { USAGE, DEFAULT_OUTPUT, stageDesktopComputer, main };
