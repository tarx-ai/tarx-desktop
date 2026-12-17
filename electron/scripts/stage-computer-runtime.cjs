'use strict'
const fs=require('node:fs/promises')
const {inspectArtifact}=require('./artifact-files.cjs')
const {assertExecutableTarget}=require('./executable-target.cjs')
const {stageEntries}=require('./stage-bundle.cjs')
const {COMPUTER_RUNTIME_FILES}=require('./computer-runtime-files.cjs')
// Vendored beside electron/computer. The official script requires ../src/computer-scope.cjs.
const {plannerDeclaration}=require('../computer/computer-scope.cjs')

// Build only. Explicit artifact roots and licenses; never infer a global Node,
// invoke npm, copy an installed profile, execute files or authorize a session.
async function stageComputerRuntime({runtimeRoot,source,runtimeLicense,node,planner,destination}){
 const nativePlanner=planner===undefined?null:plannerDeclaration(planner)
 if(typeof source!=='string'||!/^[a-f0-9]{40}$/.test(source)||
    !node||typeof node.sha256!=='string'||!/^[a-f0-9]{64}$/.test(node.sha256)||
    typeof node.licenseSha256!=='string'||!/^[a-f0-9]{64}$/.test(node.licenseSha256)||
    typeof node.version!=='string'||!/^26\.\d+\.\d+$/.test(node.version)||
    !['darwin','linux','win32'].includes(node.platform)||!['arm64','x64'].includes(node.arch))throw Error('Invalid computer runtime specification')
 const entries=[]
 for(const name of COMPUTER_RUNTIME_FILES)entries.push({...await inspectArtifact(runtimeRoot,name),destination:'runtime/cli/'+name})
 entries.push({...await inspectArtifact(runtimeRoot,runtimeLicense),destination:'runtime/LICENSE.cli'})
 const executable=await inspectArtifact(node.root,node.file,node.sha256)
 if(!((await fs.stat(executable.sourcePath)).mode&0o111))throw Error('Packaged Node must be executable')
 await assertExecutableTarget(executable.sourcePath,{platform:node.platform,arch:node.arch})
 entries.push({...executable,destination:'runtime/bin/node'})
 entries.push({...await inspectArtifact(node.root,node.licenseFile,node.licenseSha256),destination:'runtime/LICENSE.node'})
 const files=entries.map(({destination,sha256,size})=>({destination,sha256,size}))
 return stageEntries({entries,receipt:{version:1,kind:'tarx.computer.runtime',source,
  entrypoint:'runtime/cli/tarx-runtime-entry.ts',worker:'runtime/cli/tarx-computer-worker.ts',
  node:{path:'runtime/bin/node',sha256:node.sha256,declaredVersion:node.version,platform:node.platform,arch:node.arch},
  ...(nativePlanner?{planner:nativePlanner}:{}),
  files,totalBytes:files.reduce((n,file)=>n+file.size,0),releaseAccepted:false}},destination)
}
module.exports={stageComputerRuntime}
