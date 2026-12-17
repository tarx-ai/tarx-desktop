'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { validateBundleManifest } = require('./bundle-manifest.cjs');

// Packaging only: the ready receipt never grants permission to execute artifacts.
async function stageBundle({ manifest, runtimeRoot, modelRoot, destination }) {
  const validated = await validateBundleManifest(manifest, { runtimeRoot, modelRoot });
  return stageEntries(validated, destination);
}

// Internal build primitive. Callers supply a finite, inspected artifact inventory.
async function stageEntries(validated, destination) {
  if (typeof destination !== 'string' || !path.isAbsolute(destination)) {
    throw new Error('Bundle destination must be an absolute path');
  }
  const root = path.resolve(destination);
  const files = [];
  const directories = [];
  // Exclusive reservation prevents concurrent builders from replacing a bundle.
  await fsp.mkdir(root);
  directories.push(root);
  try {
    for (const entry of validated.entries) {
      const target = path.resolve(root, entry.destination);
      if (!target.startsWith(root + path.sep) || entry.destination === 'bundle-receipt.json') {
        throw new Error('Invalid bundle destination');
      }
      const segments = path.relative(root, path.dirname(target)).split(path.sep).filter(Boolean);
      let directory = root;
      for (const segment of segments) {
        directory = path.join(directory, segment);
        if (!directories.includes(directory)) {
          await fsp.mkdir(directory);
          directories.push(directory);
        }
      }
      const source = await fsp.open(entry.sourcePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const before = await source.stat();
        const current = await fsp.lstat(entry.sourcePath);
        const resolved = await fsp.realpath(entry.sourcePath);
        if (!before.isFile() || before.size === 0 || current.isSymbolicLink() ||
            before.dev !== current.dev || before.ino !== current.ino || resolved !== entry.sourcePath) {
          throw new Error('Artifact changed after validation');
        }
        const mode = entry.destination.startsWith('runtime/') && (before.mode & 0o111) ? 0o700 : 0o600;
        const output = await fsp.open(target, 'wx', mode);
        files.push(target);
        let size = 0;
        const hash = createHash('sha256');
        try {
          for await (const chunk of source.createReadStream({ autoClose: false })) {
            size += chunk.length;
            hash.update(chunk);
            let offset = 0;
            while (offset < chunk.length) {
              const { bytesWritten } = await output.write(chunk, offset, chunk.length - offset);
              if (bytesWritten === 0) throw new Error('Artifact copy made no progress');
              offset += bytesWritten;
            }
          }
          await output.sync();
          const after = await source.stat();
          if (size !== entry.size || hash.digest('hex') !== entry.sha256 ||
              before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
            throw new Error('Artifact changed while staging');
          }
        } finally {
          await output.close();
        }
      } finally {
        await source.close();
      }
    }
    const receipt = { ...validated.receipt, state: 'staged', executionAuthorized: false };
    const temporaryReceipt = path.join(root, `.receipt-${randomUUID()}.tmp`);
    await fsp.writeFile(temporaryReceipt, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    files.push(temporaryReceipt);
    const readyPath = path.join(root, 'bundle-receipt.json');
    // A hard link publishes the complete receipt atomically and refuses overwrite.
    await fsp.link(temporaryReceipt, readyPath);
    files.push(readyPath);
    await fsp.unlink(temporaryReceipt);
    files.splice(files.indexOf(temporaryReceipt), 1);
    return { destination: root, receipt };
  } catch (error) {
    // Remove only paths created by this invocation. Unexpected files survive.
    for (const file of files.reverse()) await fsp.unlink(file).catch(() => {});
    for (const directory of directories.reverse()) await fsp.rmdir(directory).catch(() => {});
    throw error;
  }
}

module.exports = { stageBundle, stageEntries };
