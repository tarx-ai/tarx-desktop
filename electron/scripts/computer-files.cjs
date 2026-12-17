'use strict'
const CORE_TOOL_FILES=Object.freeze(['adapter.js','envelope.js','policy.js','refs.js','redact.js','package.json'])
// Explicit native worker import closure; never copy arbitrary checkout files.
const CORE_WORKER_FILES=Object.freeze([...CORE_TOOL_FILES,'loop.js','model.js','observe.js','events.js','dialog.js'])
module.exports={CORE_TOOL_FILES,CORE_WORKER_FILES}
