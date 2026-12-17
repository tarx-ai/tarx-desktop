'use strict'

const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const path = require('node:path')
const { createHash, randomBytes } = require('node:crypto')

const MAX_BYTES = 512 * 1024
const PHASES = new Set(['host_start', 'listener_start', 'listener_stop', 'token_read', 'planned', 'consent', 'receipt_read', 'delivery_ack', 'stopped'])
const FAILURES = new Set(['consent_layout_hidden', 'consent_layout_invalid', 'consent_layout_moved', 'consent_cancelled', 'daemon_token_unavailable', 'delivery_ack_failed', 'computer_receipt_not_found', 'computer_receipt_ambiguous', 'computer_receipt_not_verified', 'computer_receipt_connection_required', 'computer_receipt_unavailable', 'computer_unavailable'])

function deliveryTrace(requestId) {
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(requestId)) return null
  return createHash('sha256').update('tarx-tool-delivery-v1:' + requestId).digest('hex').slice(0, 32)
}

function projectToolEvent({ phase, status, traceId, durationMs, verified, failure } = {}) {
  if (!PHASES.has(phase) || !['running', 'completed', 'failed', 'cancelled'].includes(status)) return null
  return {
    tool: 'computer_use', phase, status, surface: 'desktop',
    verified: status === 'completed' && verified === true,
    failure: status === 'failed' ? (FAILURES.has(failure) ? failure : 'computer_unavailable') : null,
    traceId: typeof traceId === 'string' && /^[a-f0-9]{32}$/.test(traceId) ? traceId : null,
    durationMs: Number.isInteger(durationMs) && durationMs >= 0 && durationMs <= 600000 ? durationMs : null,
  }
}

function createToolRunJournal({ directory, submit }) {
  const file = path.join(directory, 'tool-runs.jsonl')
  const previous = file + '.1'
  const hostTrace = randomBytes(16).toString('hex')
  let pending = Promise.resolve()
  let queued = 0

  async function openJournal() {
    const handle = await fs.open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600)
    const stat = await handle.stat()
    if (!stat.isFile() || (stat.mode & 0o077) || (process.getuid && stat.uid !== process.getuid())) {
      await handle.close()
      throw Error('diagnostics_unavailable')
    }
    return { handle, stat }
  }

  return function record(input) {
    if (queued >= 128) return
    const event = projectToolEvent(input)
    if (!event) return
    event.traceId ??= hostTrace
    queued++
    pending = pending.then(async () => {
      const record = { time: new Date().toISOString(), ...event }
      const line = JSON.stringify(record) + '\n'
      await fs.mkdir(directory, { recursive: true, mode: 0o700 })
      let { handle, stat } = await openJournal()
      try {
        if (stat.size + Buffer.byteLength(line) > MAX_BYTES) {
          await handle.close()
          await fs.rename(file, previous)
          ;({ handle } = await openJournal())
        }
        await handle.appendFile(line)
      } finally { await handle.close() }
    }).catch(() => undefined).finally(() => { queued-- })
    void Promise.resolve().then(() => submit?.(event)).catch(() => undefined)
  }
}

module.exports = { createToolRunJournal, deliveryTrace, projectToolEvent }
