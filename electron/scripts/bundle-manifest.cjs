'use strict';
const { identifier, relativeFile, inspectArtifact } = require('./artifact-files.cjs');

function checkShape(manifest) {
  if (!manifest || manifest.version !== 1 || !manifest.runtime || !Array.isArray(manifest.runtime.files) ||
      manifest.runtime.files.length === 0 || !Array.isArray(manifest.models) || manifest.models.length === 0 ||
      manifest.runtime.files.length + 1 + manifest.models.length * 2 > 128) throw new Error('Invalid bundle manifest');
  identifier(manifest.runtime.id); identifier(manifest.runtime.version);
  const ids = new Set();
  for (const model of manifest.models) {
    identifier(model.id); identifier(model.version);
    if (ids.has(model.id)) throw new Error('Duplicate model identifier');
    ids.add(model.id);
  }
  const destinations = new Set();
  function reserve(prefix, file, destination = file) {
    relativeFile(file);
    const key = `${prefix}/${destination}`.normalize('NFC').toLowerCase();
    if (destinations.has(key)) throw new Error('Duplicate bundle destination');
    destinations.add(key);
  }
  const runtimePrefix = `runtime/${manifest.runtime.id}`;
  for (const file of manifest.runtime.files) reserve(runtimePrefix, file.relativePath);
  reserve(runtimePrefix, manifest.runtime.licenseRelativePath, 'LICENSE');
  for (const model of manifest.models) {
    const prefix = `models/${model.id}/${model.version}`;
    reserve(prefix, model.relativePath);
    reserve(prefix, model.licenseRelativePath, 'LICENSE');
  }
}

async function validateBundleManifest(manifest, { runtimeRoot, modelRoot }) {
  checkShape(manifest);
  const entries = [];
  const destinations = new Set();
  async function add(root, relativePath, sha256, destination) {
    if (destinations.has(destination)) throw new Error('Duplicate bundle destination');
    destinations.add(destination);
    if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Artifact hash required');
    entries.push({ ...await inspectArtifact(root, relativePath, sha256), destination });
  }
  const runtime = manifest.runtime;
  const runtimePrefix = `runtime/${runtime.id}`;
  for (const file of runtime.files) await add(runtimeRoot, file.relativePath, file.sha256, `${runtimePrefix}/${file.relativePath}`);
  await add(runtimeRoot, runtime.licenseRelativePath, runtime.licenseSha256, `${runtimePrefix}/LICENSE`);
  for (const model of manifest.models) {
    const prefix = `models/${model.id}/${model.version}`;
    await add(modelRoot, model.relativePath, model.sha256, `${prefix}/${model.relativePath}`);
    await add(modelRoot, model.licenseRelativePath, model.licenseSha256, `${prefix}/LICENSE`);
  }
  const files = entries.map(({ destination, sha256, size }) => ({ destination, sha256, size }));
  return { entries, receipt: { version: 1, runtime: { id: runtime.id, version: runtime.version },
    models: manifest.models.map(({ id, version }) => ({ id, version })), files,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0) } };
}

module.exports = { validateBundleManifest, checkShape };
