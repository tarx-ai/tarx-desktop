'use strict'
// tarx-cli native host import closure, including its forked worker. No recursive
// checkout copy: credentials, installed state, tests and node_modules stay out.
const COMPUTER_RUNTIME_FILES=Object.freeze([
 'cli-principal.ts','local-json-store.ts','tarx-bounded-task.ts',
 'tarx-browser-bridge.ts','tarx-browser-pairing.ts','tarx-capability-manifest.ts',
 'tarx-computer-consent.ts','tarx-computer-executor.ts','tarx-computer-planner.ts',
 'tarx-supercomputer-planner.ts','tarx-computer-task.ts','tarx-computer-worker.ts','tarx-context-cache.ts',
 'tarx-context-consumer.ts','tarx-context-runtime.ts','tarx-eve-listener.ts',
 'tarx-eve-transport.ts','tarx-eve-worker.ts','tarx-local-learning.ts',
 'tarx-owned-worker.ts','tarx-personal-config.ts','tarx-personal-turn.ts',
 'tarx-public-worker-profile.ts','tarx-runtime-entry.ts','tarx-runtime-http.ts','package.json'
])
const RUNTIME_PATHS=Object.freeze([...COMPUTER_RUNTIME_FILES.map(name=>'runtime/cli/'+name),
 'runtime/bin/node','runtime/LICENSE.cli','runtime/LICENSE.node'])
module.exports={COMPUTER_RUNTIME_FILES,RUNTIME_PATHS}
