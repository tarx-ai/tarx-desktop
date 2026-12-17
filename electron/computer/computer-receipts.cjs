'use strict'
// Read metadata from the existing private task ledger. This module cannot
// create identity, pairing, consent, a listener, an executor or another store.
const fs=require('node:fs/promises')
const {constants}=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const opaque=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
const request=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{8,80}$/.test(value)
const session=value=>typeof value==='string'&&/^wrun_[0-9A-Z]{20,32}$/.test(value)
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const object=value=>value&&typeof value==='object'&&!Array.isArray(value)
const keys=(value,expected)=>object(value)&&Object.keys(value).sort().join(',')===expected.split(',').sort().join(',')
const fail=code=>{throw Error(code)}
function receiptReadInput(input){
 if(!object(input)||Object.keys(input).some(key=>!['channelId','agentId','requestId'].includes(key))||!opaque(input.channelId)||
  !(opaque(input.agentId)||typeof input.agentId==='string'&&/^channel-agent:[A-Za-z0-9-]{1,128}$/.test(input.agentId))||
  input.requestId!==undefined&&!request(input.requestId))fail('invalid_computer_receipt_request')
 return structuredClone(input)
}
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs
async function privateRead(file,limit){
 const before=await fs.lstat(file)
 if(!before.isFile()||before.isSymbolicLink()||before.uid!==process.getuid()||(before.mode&0o077)||before.size<1||before.size>limit)fail('computer_receipt_unavailable')
 const fd=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
 try{
  if(!same(before,await fd.stat()))fail('computer_receipt_unavailable')
  const bytes=Buffer.alloc(limit+1);let length=0
  for(;;){const read=await fd.read(bytes,length,bytes.length-length,null);length+=read.bytesRead;if(length>limit)fail('computer_receipt_unavailable');if(read.bytesRead===0)break}
  if(length!==before.size||!same(before,await fd.stat())||!same(before,await fs.lstat(file)))fail('computer_receipt_unavailable')
  return bytes.subarray(0,length).toString('utf8')
 }finally{await fd.close()}
}
function verifiedRecord(key,row,coreSource){
 if(!keys(row,'task,request_id,session_id,channel_id,agent_id,subject_id,install_id,intent_sha256,status,execution_exit,receipt')||row.task!=='computer_use'||row.status!=='completed'||
  !request(row.request_id)||!session(row.session_id)||!opaque(row.channel_id)||!(opaque(row.agent_id)||/^channel-agent:[A-Za-z0-9-]{1,128}$/.test(row.agent_id))||
  !/^tvs_[a-f0-9]{32}$/.test(row.subject_id)||!opaque(row.install_id)||!digest(row.intent_sha256)||key!=='computer:'+hash([row.subject_id,row.install_id,row.request_id]))return false
 const proof=row.execution_exit,receipt=row.receipt
 if(!keys(proof,'kind,version,request_id,session_id,channel_id,agent_id,subject_id,install_id,intent_sha256,core_source')||proof.kind!=='computer_execution_exit'||proof.version!==1||proof.core_source!==coreSource||
  !['request_id','session_id','channel_id','agent_id','subject_id','install_id','intent_sha256'].every(field=>proof[field]===row[field]))return false
 return keys(receipt,'kind,session_id,channel_id,agent_id,independent_verified,native_actions,model_calls,core_source,execution_mode,billing_truth')&&receipt.kind==='computer_use'&&receipt.independent_verified===true&&
  ['session_id','channel_id','agent_id'].every(field=>receipt[field]===row[field])&&receipt.core_source===coreSource&&receipt.billing_truth==='not_a_charge'&&
  ['supercomputer','local_model','deterministic_actuator'].includes(receipt.execution_mode)&&[receipt.native_actions,receipt.model_calls].every(value=>Number.isInteger(value)&&value>=0&&value<=50)
}
/** Read-only install identity. This does not create the profile or a replacement
 * install; a missing or unsafe file is unavailable. */
async function readInstallIdentity(stateDirectory){
 if(!path.isAbsolute(stateDirectory))fail('computer_receipt_unavailable')
 const directory=await fs.lstat(stateDirectory)
 if(!directory.isDirectory()||directory.isSymbolicLink()||directory.uid!==process.getuid()||(directory.mode&0o077))fail('computer_receipt_unavailable')
 const install=(await privateRead(path.join(stateDirectory,'install-id'),256)).trim()
 if(!opaque(install))fail('computer_receipt_unavailable')
 return {install_id:install,directory}
}
/** Read one completion record from the durable ledger. `identity.subject_id` is
 * optional: a restarted host can name only the install, then `verifySubject`
 * must confirm the current account against the existing credential before the
 * record is accepted. No pairing, grant, listener or model is created here. */
async function readVerifiedComputerReceipt({stateDirectory,identity,channelId,agentId,requestId,coreSource,stillAuthorized,verifySubject}){
 try{
  if(!path.isAbsolute(stateDirectory)||!object(identity)||!opaque(identity.install_id)||
   !/^[a-f0-9]{40}$/.test(coreSource)||typeof stillAuthorized!=='function')fail('computer_receipt_connection_required')
  const install=await readInstallIdentity(stateDirectory)
  if(install.install_id!==identity.install_id)fail('computer_receipt_connection_required')
  const knownSubject=identity.subject_id
  if(knownSubject!==undefined&&!/^tvs_[a-f0-9]{32}$/.test(knownSubject))fail('computer_receipt_connection_required')
  if(knownSubject!==undefined&&!await stillAuthorized(knownSubject))fail('computer_receipt_connection_required')
  let all
  try{all=JSON.parse(await privateRead(path.join(stateDirectory,'computer-tasks.json'),1024*1024))}
  catch(error){if(error.code==='ENOENT')fail('computer_receipt_not_found');throw error}
  if(!object(all)||Object.keys(all).length>512)fail('computer_receipt_unavailable')
  let matches=Object.entries(all).filter(([,row])=>object(row)&&row.status==='completed'&&row.install_id===identity.install_id&&row.channel_id===channelId&&row.agent_id===agentId&&(requestId===undefined||row.request_id===requestId)&&(knownSubject===undefined||row.subject_id===knownSubject))
  if(matches.length===0)fail('computer_receipt_not_found')
  let subjectId=knownSubject
  if(subjectId===undefined){
   // The ledger is not identity authority. Use it only to name one candidate,
   // then require the existing account verifier to confirm that candidate.
   const candidates=[...new Set(matches.map(([,row])=>row.subject_id).filter(value=>/^tvs_[a-f0-9]{32}$/.test(value)))]
   if(candidates.length===0)fail('computer_receipt_not_verified')
   if(candidates.length!==1)fail('computer_receipt_ambiguous')
   if(typeof verifySubject!=='function'||!await verifySubject(candidates[0]))fail('computer_receipt_connection_required')
   subjectId=candidates[0]
   matches=matches.filter(([,row])=>row.subject_id===subjectId)
   if(matches.length===0)fail('computer_receipt_not_found')
  }
  // The ledger has no chronology field. Never invent which of several tasks is "last".
  if(matches.length!==1)fail('computer_receipt_ambiguous')
  const [key,row]=matches[0]
  if(!verifiedRecord(key,row,coreSource))fail('computer_receipt_not_verified')
  const currentDirectory=await fs.lstat(stateDirectory)
  if(currentDirectory.dev!==install.directory.dev||currentDirectory.ino!==install.directory.ino||!await stillAuthorized(subjectId))fail('computer_receipt_connection_required')
  return {kind:'computer_receipt',request_id:row.request_id,session_id:row.session_id,channel_id:row.channel_id,agent_id:row.agent_id,status:'completed',receipt:structuredClone(row.receipt)}
 }catch(error){if(/^computer_receipt_[a-z_]+$/.test(error?.message??''))throw error;fail('computer_receipt_unavailable')}
}
module.exports={receiptReadInput,readInstallIdentity,readVerifiedComputerReceipt}
