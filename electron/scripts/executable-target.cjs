'use strict'
const fs=require('node:fs/promises')
const {constants}=require('node:fs')

const MAX_PE_OFFSET=0x1000
const HEADER_BYTES=MAX_PE_OFFSET+24+112
const fail=()=>{throw Error('executable_target_mismatch')}
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs

// Target-header consistency only: no execution, signature, version, loader,
// dependency, provenance or licensing acceptance. Existing hash/copy gates stay.
async function assertExecutableTarget(filePath,{platform,arch}={}){
 if(typeof filePath!=='string'||!['darwin','linux','win32'].includes(platform)||!['arm64','x64'].includes(arch))fail()
 const declared=await fs.lstat(filePath)
 if(!declared.isFile()||declared.isSymbolicLink())fail()
 const fd=await fs.open(filePath,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0))
 try{
  const before=await fd.stat()
  if(!before.isFile()||!same(before,declared))fail()
  const buffer=Buffer.alloc(HEADER_BYTES)
  let length=0
  while(length<Math.min(before.size,HEADER_BYTES)){
   const {bytesRead}=await fd.read(buffer,length,Math.min(before.size,HEADER_BYTES)-length,length)
   if(!bytesRead)fail()
   length+=bytesRead
  }
  const after=await fs.lstat(filePath)
  if(!after.isFile()||after.isSymbolicLink()||!same(before,await fd.stat())||!same(before,after))fail()
  const h=buffer.subarray(0,length),need=n=>{if(h.length<n)fail()}
  if(platform==='darwin'){
   need(32)
   if(h.readUInt32LE(0)!==0xfeedfacf||h.readUInt32LE(12)!==2||
      h.readUInt32LE(4)!==(arch==='arm64'?0x0100000c:0x01000007))fail()
  }else if(platform==='linux'){
   need(64)
   if(!h.subarray(0,7).equals(Buffer.from([0x7f,0x45,0x4c,0x46,2,1,1]))||![0,3].includes(h[7])||
      ![2,3].includes(h.readUInt16LE(16))||h.readUInt16LE(18)!==(arch==='arm64'?183:62)||
      h.readUInt32LE(20)!==1||h.readUInt16LE(52)!==64)fail()
  }else{
   need(64)
   if(h.readUInt16LE(0)!==0x5a4d)fail()
   const pe=h.readUInt32LE(60)
   if(pe<64||pe>MAX_PE_OFFSET)fail()
   need(pe+24+112)
   const optional=h.readUInt16LE(pe+20),flags=h.readUInt16LE(pe+22)
   if(h.readUInt32LE(pe)!==0x00004550||h.readUInt16LE(pe+4)!==(arch==='arm64'?0xaa64:0x8664)||
      optional<112||optional>4096||pe+24+optional>before.size||h.readUInt16LE(pe+24)!==0x20b||
      !(flags&2)||(flags&0x2000))fail()
  }
 }finally{await fd.close()}
}
module.exports={assertExecutableTarget}
