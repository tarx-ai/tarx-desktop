'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

function identifier(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value) || value.includes('..')) {
    throw new Error('Invalid artifact identifier or version');
  }
  return value;
}

function relativeFile(value) {
  if (typeof value !== 'string' || value.length > 512 || value.includes('\\') || value.includes('\0') ||
      /[\x00-\x1f\x7f]/.test(value) || path.posix.isAbsolute(value) || /^[a-zA-Z]:/.test(value)) throw new Error('Invalid artifact path');
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' ||
    /^(\.env(?:\..*)?|\.git|\.ssh|\.aws|\.tarx|logs?|credentials?(?:\..*)?|secrets?(?:\..*)?|tokens?(?:\..*)?|chat-key(?:\..*)?|pairs\.json|owners\.json)$/i.test(part))) {
    throw new Error('Unsafe or private artifact path');
  }
  return value;
}

async function inspectArtifact(root, relativePath, expectedHash) {
  relativeFile(relativePath);
  if (expectedHash !== undefined && !/^[a-f0-9]{64}$/.test(expectedHash)) throw new Error('Invalid artifact hash');
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('Artifact root must be absolute');
  const rootStat = await fsp.lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('Invalid artifact root');
  const canonicalRoot = await fsp.realpath(root);
  let sourcePath = canonicalRoot;
  for (const part of relativePath.split('/')) {
    sourcePath = path.join(sourcePath, part);
    if ((await fsp.lstat(sourcePath)).isSymbolicLink()) throw new Error('Symlink artifacts are not allowed');
  }
  if (!(await fsp.realpath(sourcePath)).startsWith(canonicalRoot + path.sep)) throw new Error('Artifact escaped root');
  const declared = await fsp.lstat(sourcePath);
  if (!declared.isFile() || declared.size === 0) throw new Error('Artifact must be a nonempty regular file');
  const handle = await fsp.open(sourcePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = await handle.stat();
    const current = await fsp.lstat(sourcePath);
    if (!before.isFile() || before.size === 0 || before.ino !== current.ino || before.dev !== current.dev || current.isSymbolicLink()) {
      throw new Error('Artifact must be a nonempty regular file');
    }
    const hash = createHash('sha256');
    let size = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false })) { hash.update(chunk); size += chunk.length; }
    const sha256 = hash.digest('hex');
    const after = await handle.stat();
    if (size !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs ||
        (expectedHash !== undefined && sha256 !== expectedHash)) throw new Error('Artifact bytes changed or hash mismatch');
    return { sourcePath, sha256, size };
  } finally { await handle.close(); }
}

module.exports = { identifier, relativeFile, inspectArtifact };
