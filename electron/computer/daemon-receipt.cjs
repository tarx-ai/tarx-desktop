'use strict'
// Read the install-scoped daemon token and acknowledge a receipt delivery. This
// is main-process only: the renderer never sees the token or the daemon URL.
const {lstat,readFile}=require('node:fs/promises')
const path=require('node:path')

const REQUEST=/^[A-Za-z0-9_-]{8,80}$/
const OPAQUE=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const TOKEN=/^[a-f0-9]{64}$/

async function readToken(stateDirectory){
 try{
  if(!path.isAbsolute(stateDirectory))return null
  const file=path.join(stateDirectory,'daemon.token')
  const info=await lstat(file)
  if(!info.isFile()||info.isSymbolicLink()||info.uid!==process.getuid?.()||(info.mode&0o077)||info.size<1||info.size>128)return null
  const token=(await readFile(file,'utf8')).trim()
  return TOKEN.test(token)?token:null
 }catch{return null}
}

/** Best effort by design: a missing/stopped daemon must not block a ledger read.
 * The daemon validates the task/channel/agent before marking the outbox row. */
async function ackDaemonReceipt(input){
 try{
  if(!input||typeof input!=='object')return false
  const {stateDirectory,requestId,channelId,agentId,onToken,url='http://127.0.0.1:3272'}=input
  if(!REQUEST.test(requestId)||!OPAQUE.test(channelId)||!OPAQUE.test(agentId))return false
  const token=await readToken(stateDirectory)
  onToken?.(Boolean(token))
  if(!token)return false
  const response=await fetch(`${url}/v1/receipts/ack`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({request_id:requestId,channel_id:channelId,agent_id:agentId}),signal:AbortSignal.timeout(1500),redirect:'error'})
  return response.ok
 }catch{return false}
}

module.exports={ackDaemonReceipt,readToken}
