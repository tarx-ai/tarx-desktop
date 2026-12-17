'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const {inspectArtifact,relativeFile}=require('../scripts/artifact-files.cjs')
const {CORE_TOOL_FILES,CORE_WORKER_FILES}=require('../scripts/computer-files.cjs')
const {createComputerProcess}=require('./computer-process.cjs')
const {closeOwnedComputerHosts}=require('./computer-cleanup.cjs')
const {tmpdir}=require('node:os')

async function createOwnedComputerCore({AgentDesktop,buildActionArgv,parseEnvelope,bin,source}){
 // Match the core runtime's short path: Darwin Unix sockets have a 104-byte limit.
 const home=await fs.mkdtemp(path.join(await fs.realpath(process.platform==='darwin'?'/tmp':tmpdir()),'tarx-cu-'))
 const transport=createComputerProcess({bin,parseEnvelope,home})
 class OwnedDesktop extends AgentDesktop {
  exec(argv,options){return transport.exec(argv,options)}
  async listApps(app){
   // Discover open apps through the core's window inventory. The adapter's
   // all-app inventory can block on unrelated applications on a busy Mac.
   // Apps without windows remain launchable by their explicit name.
   const windows=await this.listWindows(app)
   const rows=Array.isArray(windows)?windows:windows?.windows
   if(!Array.isArray(rows))throw Error('app_inventory_unavailable')
   const apps=new Map()
   for(const row of rows)if(Number.isInteger(row.pid)&&typeof row.app_name==='string'&&row.app_name)apps.set(row.pid,{name:row.app_name,pid:row.pid})
   return [...apps.values()]
  }
 }
 return {ad:new OwnedDesktop(),cancel:()=>transport.cancel(),buildActionArgv,source,async close(){
  transport.cancel();await closeOwnedComputerHosts(home,bin);await fs.rm(home,{recursive:true,force:true})
 }}
}

/** Inspection only: no import, binary execution, session or ambient Node lookup. */
async function inspectBundledComputerCore(resourcesPath){
 const root=path.join(resourcesPath,'computer')
 await inspectArtifact(root,'manifest.json')
 const manifest=JSON.parse(await fs.readFile(path.join(root,'manifest.json'),'utf8'))
 if(![1,2].includes(manifest.version)||manifest.kind!=='tarx.computer'||!/^[a-f0-9]{40}$/.test(manifest.source)||
  !Array.isArray(manifest.files)||manifest.files.length<5||manifest.files.length>64)throw Error('computer_artifacts_unavailable')
 const files=new Set()
 for(const file of manifest.files){relativeFile(file.path);if(typeof file.sha256!=='string'||!/^[a-f0-9]{64}$/.test(file.sha256)||files.has(file.path))throw Error('computer_artifacts_unavailable');files.add(file.path)}
 for(const file of manifest.files)await inspectArtifact(root,file.path,file.sha256)
 const prefix=manifest.version===2?'core/':'',names=manifest.version===2?CORE_WORKER_FILES:CORE_TOOL_FILES
 const required=[...names.map(name=>prefix+name),'agent-desktop','LICENSE.core','LICENSE.adapter']
 if(required.some(name=>!files.has(name)))throw Error('computer_artifacts_unavailable')
 const coreDirectory=await fs.realpath(path.join(root,prefix))
 if(manifest.version===2&&(files.size!==required.length||
  JSON.stringify((await fs.readdir(coreDirectory)).sort())!==JSON.stringify([...names].sort())))throw Error('computer_artifact_inventory_mismatch')
 const hashes=new Map(manifest.files.map(file=>[file.path,file.sha256]))
 return {formatVersion:manifest.version,workerCompatible:manifest.version===2,coreSource:manifest.source,coreDirectory,
  files:Object.fromEntries(names.map(name=>[name,hashes.get(prefix+name)])),
  adapter:{path:(await inspectArtifact(root,'agent-desktop',hashes.get('agent-desktop'))).sourcePath,sha256:hashes.get('agent-desktop')}}
}
/** Signed app resources carry a hashed core + adapter. No PATH/global fallback. */
async function loadBundledComputerCore(resourcesPath){
 const payload=await inspectBundledComputerCore(resourcesPath)
 const [{AgentDesktop},{buildActionArgv},{parseEnvelope}]=await Promise.all(['adapter.js','policy.js','envelope.js'].map(name=>import(pathToFileURL(path.join(payload.coreDirectory,name)).href)))
 return createOwnedComputerCore({AgentDesktop,buildActionArgv,parseEnvelope,bin:payload.adapter.path,source:payload.coreSource})
}
module.exports={loadBundledComputerCore,createOwnedComputerCore,inspectBundledComputerCore}
