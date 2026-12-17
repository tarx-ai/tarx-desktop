'use strict'
const {request:requestHTTP}=require('node:http')
const object=value=>value&&typeof value==='object'&&!Array.isArray(value)
const opaque=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
const requestId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{8,80}$/.test(value)
function computerTransportInput(value){
 if(!object(value)||Object.keys(value).sort().join(',')!=='bearer,request'||typeof value.bearer!=='string'||!/^tpc_[a-f0-9]{64}$/.test(value.bearer)||!object(value.request))throw Error('invalid_computer_transport_request')
 const r=value.request,keys=Object.keys(r).sort().join(',')
 if(r.action==='capabilities'&&keys==='action')return structuredClone(value)
 if(['read','cancel'].includes(r.action)&&keys==='action,request_id'&&requestId(r.request_id))return structuredClone(value)
 const t=r.task
 if(r.action!=='submit'||keys!=='action,task'||!object(t)||Object.keys(t).some(key=>!['request_id','task','session_id','channel_id','agent_id','goal','context'].includes(key))||
  t.task!=='computer_use'||!requestId(t.request_id)||typeof t.session_id!=='string'||!/^wrun_[0-9A-Z]{20,32}$/.test(t.session_id)||!opaque(t.channel_id)||
  !(opaque(t.agent_id)||typeof t.agent_id==='string'&&/^channel-agent:[A-Za-z0-9-]{1,128}$/.test(t.agent_id))||typeof t.goal!=='string'||!t.goal.trim()||t.goal.length>2000||
  t.context!==undefined&&(typeof t.context!=='string'||!/^[a-f0-9]{64}$/.test(t.context))||Buffer.byteLength(JSON.stringify(t))>32768)throw Error('invalid_computer_transport_request')
 return structuredClone(value)
}
function requestOwnedComputerListener({port,bearer,request,signal}){
 // Port is supplied only by the native-owned listener, never the renderer.
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('computer_runtime_unavailable')
 const r=computerTransportInput({bearer,request}).request
 const pathname=r.action==='capabilities'?'/task-capabilities':r.action==='submit'?'/computer-tasks':'/computer-tasks/'+r.request_id+(r.action==='cancel'?'/cancel':'')
 const body=r.action==='submit'?JSON.stringify(r.task):''
 let deadline
 return new Promise((resolve,reject)=>{
  const req=requestHTTP({hostname:'127.0.0.1',port,path:pathname,method:r.action==='read'||r.action==='capabilities'?'GET':'POST',agent:false,signal,
   headers:{origin:'https://www.tarx.com',authorization:'Bearer '+bearer,'content-type':'application/json','content-length':String(Buffer.byteLength(body))}},response=>{
   const chunks=[];let size=0
   response.on('data',chunk=>{size+=chunk.length;if(size>65536){req.destroy(Error('computer_response_unavailable'));return}chunks.push(Buffer.from(chunk))})
   response.on('error',()=>reject(Error('computer_response_unavailable')))
   response.on('aborted',()=>reject(Error('computer_response_unavailable')))
   response.on('end',()=>{try{
    if(!Number.isInteger(response.statusCode)||response.statusCode>=300&&response.statusCode<400)throw Error('redirect_refused')
    resolve({status:response.statusCode,body:JSON.parse(Buffer.concat(chunks).toString('utf8'))})
   }catch{reject(Error('computer_response_unavailable'))}})
  })
  req.setTimeout(6500,()=>req.destroy(Error('computer_response_unavailable')))
  deadline=setTimeout(()=>req.destroy(Error('computer_response_unavailable')),6500)
  req.on('error',()=>reject(Error('computer_response_unavailable')))
  req.end(body)
 }).finally(()=>clearTimeout(deadline))
}
module.exports={computerTransportInput,requestOwnedComputerListener}
