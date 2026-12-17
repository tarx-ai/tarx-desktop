'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {inspectArtifact}=require('./artifact-files.cjs')
const {CORE_WORKER_FILES}=require('./computer-files.cjs')

/** Explicit artifact input only. This copies no developer profile, env or model
 * state, executes no binary, and grants no computer permission. */
async function stageComputer({coreRoot,coreSource,adapterRoot,adapterFile,coreLicense,adapterLicense,destination}){
 if(!/^[a-f0-9]{40}$/.test(coreSource)||!path.isAbsolute(destination))throw Error('Invalid computer artifact source')
 const entries=[]
 for(const name of CORE_WORKER_FILES)entries.push({...(await inspectArtifact(coreRoot,name)),path:`core/${name}`})
 entries.push({...(await inspectArtifact(adapterRoot,adapterFile)),path:'agent-desktop'})
 entries.push({...(await inspectArtifact(coreRoot,coreLicense)),path:'LICENSE.core'})
 entries.push({...(await inspectArtifact(adapterRoot,adapterLicense)),path:'LICENSE.adapter'})
 await fs.mkdir(destination)
 await fs.mkdir(path.join(destination,'core'))
 for(const entry of entries){
  const bytes=await fs.readFile(entry.sourcePath)
  if(createHash('sha256').update(bytes).digest('hex')!==entry.sha256)throw Error('Computer artifact changed during staging')
  await fs.writeFile(path.join(destination,entry.path),bytes,{flag:'wx',mode:entry.path==='agent-desktop'?0o700:0o600})
 }
 const manifest={version:2,kind:'tarx.computer',source:coreSource,files:entries.map(({path,sha256})=>({path,sha256}))}
 await fs.writeFile(path.join(destination,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600})
 return {kind:manifest.kind,source:coreSource,files:entries.length,bytes:entries.reduce((n,e)=>n+e.size,0),executionAuthorized:false}
}
module.exports={stageComputer}
