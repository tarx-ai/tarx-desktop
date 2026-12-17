'use strict'
const { spawn } = require('node:child_process')

/** Owned adapter invocations only. Stop kills these children, never an app or a
 * shared service. Action delivery can be uncertain; callers must not replay it. */
function createComputerProcess({ bin, parseEnvelope, home, spawnImpl = spawn }) {
  const children = new Set()
  const env = {}
  for (const name of ['HOME', 'PATH', 'TMPDIR', 'USER', 'LOGNAME', 'LANG', 'LC_ALL']) if (process.env[name]) env[name] = process.env[name]
  if (home) { env.HOME = home; env.TMPDIR = home }
  return {
    cancel() { for (const child of children) child.kill('SIGKILL') },
    exec(argv, options = {}) {
      return new Promise((resolve, reject) => {
        const child = spawnImpl(bin, argv, { shell: false, stdio: ['ignore', 'pipe', 'ignore'], env })
        children.add(child)
        let size = 0, stopped = false, settled = false
        const chunks = []
        const timer = setTimeout(() => { stopped = true; child.kill('SIGKILL') }, Math.min(options.timeoutMs ?? 5000, 6000))
        function finish(error, result) {
          if (settled) return
          settled = true; clearTimeout(timer); children.delete(child)
          if (error) reject(error); else resolve(result)
        }
        child.stdout.on('data', chunk => {
          size += chunk.length
          if (size > 16 * 1024 * 1024) { stopped = true; child.kill('SIGKILL') } else chunks.push(chunk)
        })
        child.once('error', () => finish(Error('computer_tool_unavailable')))
        child.once('close', code => {
          if (stopped || code === null) { finish(Error('computer_delivery_uncertain')); return }
          try {
            const result = parseEnvelope(Buffer.concat(chunks).toString('utf8'))
            if (!result.ok) {
              const nativeCode = result.error?.code
              finish(Error(typeof nativeCode === 'string' && /^[A-Z_]{1,48}$/.test(nativeCode) ? 'computer_' + nativeCode.toLowerCase() : 'computer_tool_rejected'))
              return
            }
            if (code !== 0) { finish(Error('computer_delivery_uncertain')); return }
            finish(null, result)
          } catch { finish(Error('computer_tool_rejected')) }
        })
      })
    },
  }
}
module.exports = { createComputerProcess }
