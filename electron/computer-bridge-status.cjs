'use strict';

/** Session status swallows a core-load failure before attachment.status() can
 * attach its reason. The bridge reports that official reason on the idle status. */
function surfaceBlockedComputerStatus(value, attachmentState) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  if (value.available === true || typeof value.unavailableReason === 'string') return value;
  const reason = attachmentState && attachmentState.available !== true && typeof attachmentState.reason === 'string'
    ? attachmentState.reason
    : null;
  if (!reason || !/^[a-z_]{1,64}$/.test(reason)) return value;
  return { ...value, unavailableReason: reason };
}

async function blockedComputerStatus(value, readAttachmentStatus) {
  if (!value || typeof value !== 'object' || value.available === true || typeof value.unavailableReason === 'string') return value;
  let attachmentState = null;
  try {
    attachmentState = typeof readAttachmentStatus === 'function' ? await readAttachmentStatus() : null;
  } catch {
    attachmentState = { available: false, reason: 'computer_unavailable' };
  }
  return surfaceBlockedComputerStatus(value, attachmentState);
}

module.exports = { surfaceBlockedComputerStatus, blockedComputerStatus };
