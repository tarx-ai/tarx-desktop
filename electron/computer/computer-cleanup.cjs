'use strict'
const {execFile}=require('node:child_process')
const {promisify}=require('node:util')
const {readdir,lstat}=require('node:fs/promises')
const {join}=require('node:path')
const exec=promisify(execFile)
// Current TARX runtime ownership check; only this app's private socket identifies a host.
async function closeOwnedComputerHosts(home,adapterPath) {
 if(process.platform!=='darwin')return
 const deadline=Date.now()+4500,closedPids=new Set()
 const remaining=(limit)=>{const left=deadline-Date.now();if(left<=0)throw Error('native_host_cleanup_deadline');return Math.min(limit,left)}
 const files=await readdir(home,{recursive:true})
 for(const name of files){
  if(!/^agent-desktop-host-[0-9]+\/[a-f0-9]+\.sock$/.test(name))continue
  const socket=join(home,name),info=await lstat(socket)
  if(!info.isSocket()||info.uid!==process.getuid?.())throw Error('unverified_native_host_socket')
  let pids
  try{pids=(await exec('/usr/sbin/lsof',['-t','--',socket],{timeout:remaining(2000),maxBuffer:4096})).stdout.trim()}
  catch(error){if(error.code===1)continue;throw Error('native_host_lookup_unconfirmed')}
  for(const value of new Set(pids.split(/\s+/))){
   if(!/^[1-9][0-9]{0,8}$/.test(value))throw Error('unverified_native_host_pid')
   const pid=Number(value)
   if(closedPids.has(pid))continue
   const row=(await exec('/bin/ps',['-ww','-p',value,'-o','uid=','-o','command='],{timeout:remaining(1000),maxBuffer:4096})).stdout.trim()
   const match=row.match(/^([0-9]+)\s+(.*?)$/)
   if(!match||match[2]!==adapterPath||Number(match[1])!==process.getuid?.())throw Error('unverified_native_host_identity')
   const alive=()=>{try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}}
   if(alive())process.kill(pid,'SIGTERM')
   for(let i=0;i<5&&alive();i++)await new Promise(r=>setTimeout(r,20))
   if(alive())process.kill(pid,'SIGKILL')
   for(let i=0;i<10&&alive();i++)await new Promise(r=>setTimeout(r,20))
   if(alive())throw Error('native_host_exit_unconfirmed')
   closedPids.add(pid)
  }
 }
}

module.exports={closeOwnedComputerHosts}
