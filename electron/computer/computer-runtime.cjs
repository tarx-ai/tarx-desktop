'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {inspectArtifact}=require('../scripts/artifact-files.cjs')
const {assertExecutableTarget}=require('../scripts/executable-target.cjs')
const {RUNTIME_PATHS}=require('../scripts/computer-runtime-files.cjs')
const {plannerDeclaration}=require('./computer-scope.cjs')

/** Inspection only. Hashed resources identify build inputs, never host consent.
 * Version/platform declarations are not binary provenance or planner acceptance. */
async function inspectBundledComputerRuntime(resourcesPath){
 const root=path.join(resourcesPath,'computer-runtime')
 const receiptFile=await inspectArtifact(root,'bundle-receipt.json')
 const receipt=JSON.parse(await fs.readFile(receiptFile.sourcePath,'utf8'))
 const node=receipt.node
 if(receipt.version!==1||receipt.kind!=='tarx.computer.runtime'||receipt.state!=='staged'||receipt.executionAuthorized!==false||
    typeof receipt.source!=='string'||!/^[a-f0-9]{40}$/.test(receipt.source)||
    receipt.entrypoint!=='runtime/cli/tarx-runtime-entry.ts'||receipt.worker!=='runtime/cli/tarx-computer-worker.ts'||
    !node||node.path!=='runtime/bin/node'||typeof node.sha256!=='string'||!/^[a-f0-9]{64}$/.test(node.sha256)||
    typeof node.declaredVersion!=='string'||!/^26\.\d+\.\d+$/.test(node.declaredVersion)||node.platform!==process.platform||node.arch!==process.arch||
    !Array.isArray(receipt.files)||receipt.files.length!==RUNTIME_PATHS.length)throw Error('computer_runtime_unavailable')
 const files=new Map()
 for(const file of receipt.files){
  if(!RUNTIME_PATHS.includes(file.destination)||files.has(file.destination)||typeof file.sha256!=='string'||!/^[a-f0-9]{64}$/.test(file.sha256))throw Error('computer_runtime_unavailable')
  files.set(file.destination,await inspectArtifact(root,file.destination,file.sha256))
 }
 if(files.get(node.path).sha256!==node.sha256||!((await fs.stat(files.get(node.path).sourcePath)).mode&0o111))throw Error('computer_runtime_unavailable')
 try{await assertExecutableTarget(files.get(node.path).sourcePath,{platform:node.platform,arch:node.arch})}
 catch{throw Error('computer_runtime_unavailable')}
 async function walk(directory,prefix=''){
  const names=[]
  for(const name of await fs.readdir(directory)){
   const relative=prefix+name,stat=await fs.lstat(path.join(directory,name))
   if(stat.isSymbolicLink())throw Error('computer_runtime_inventory_mismatch')
   if(stat.isDirectory()){
    if(!['runtime','runtime/cli','runtime/bin'].includes(relative))throw Error('computer_runtime_inventory_mismatch')
    names.push(...await walk(path.join(directory,name),relative+'/'))
   }else if(stat.isFile())names.push(relative)
   else throw Error('computer_runtime_inventory_mismatch')
  }
  return names
 }
 const actual=(await walk(root)).sort(),expected=[...RUNTIME_PATHS,'bundle-receipt.json'].sort()
 if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error('computer_runtime_inventory_mismatch')
 return {source:receipt.source,entrypoint:files.get(receipt.entrypoint).sourcePath,
  planner:receipt.planner===undefined?null:plannerDeclaration(receipt.planner),
  runtimeDirectory:await fs.realpath(path.join(root,'runtime/cli')),
  node:{path:files.get(node.path).sourcePath,sha256:node.sha256},declaredNodeVersion:node.declaredVersion}
}
module.exports={inspectBundledComputerRuntime}
