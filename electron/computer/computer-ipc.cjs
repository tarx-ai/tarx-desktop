'use strict'
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const {deliveryTrace}=require('./tool-run-journal.cjs')
const {createComputerSession}=require('./computer-session.cjs')

/** Legacy development helper; default host uses the inspected bundled runtime. Missing material grants nothing. */
async function loadPinnedComputerRuntime(root){
 if(typeof root!=='string'||!root)return null
 try{
  const consent=await import(pathToFileURL(path.join(root,'tarx-computer-consent.ts')).href)
  const entry=await import(pathToFileURL(path.join(root,'tarx-runtime-entry.ts')).href)
  if(typeof consent.issueNativeHostGrant!=='function'||typeof consent.createComputerHostConsent!=='function'||typeof entry.runRuntimeEntry!=='function')return null
  return {
   createComputerHostConsent:consent.createComputerHostConsent,
   issueNativeHostGrant:consent.issueNativeHostGrant,
   serve(attachment){return entry.runRuntimeEntry(attachment.args,{computerHost:{artifacts:attachment.artifacts,consent:attachment.consent}})},
  }
 }catch{return null}
}

const COMPUTER_USE_CHANNELS=['computer-use:status','computer-use:observe','computer-use:run-step','computer-use:cancel']

function installComputerIPC({ipcMain,window,entry,loadCore,dialog,systemPreferences,onChange,version=null,host=null,runtime=null,attachment=null,taskConsent=null,toolRun=()=>{},computerUse=null}){
 const contents=window.webContents
 let preparing=null
 const trusted=event=>{
  if(contents.isDestroyed?.()||event.sender!==contents||event.senderFrame!==contents.mainFrame)return false
  try{const url=new URL(event.senderFrame.url);return url.origin===new URL(entry).origin&&url.pathname==='/agent'}catch{return false}
 }
 const session=createComputerSession({loadCore,isAccessible:()=>process.platform!=='darwin'||systemPreferences?.isTrustedAccessibilityClient(false)===true,onChange,host,runtime,attachment,loadRuntime:()=>loadPinnedComputerRuntime(host?.cliRoot),
  approve:async request=>{
   if(taskConsent?.active)return taskConsent.approve(request)
   throw Error('native_conversation_required')
  }})
 ipcMain.handle('tarx:computer',async(event,method,input)=>{
  if(!trusted(event))return {ok:false,error:'untrusted_surface'}
  try{
   if(preparing&&!['status','desktopStatus','receipt','stop','permissionStatus','permissionLayout'].includes(method))throw Error('computer_busy')
   let value
   if(method==='desktopStatus')value={kind:'tarx.desktop',connected:true,version,update:{state:'not_checked'}}
   else if(method==='status')value=await session.status()
   else if(method==='permissionStatus')value=taskConsent?.permission??null
   else if(method==='permissionLayout'){if(!taskConsent?.layout)throw Error('native_permission_unavailable');value=taskConsent.layout(input)}
   else if(method==='request')value=await session.request(input)
   else if(method==='receipt'){
    if(typeof attachment?.readReceipt!=='function')throw Error('computer_receipt_unavailable')
    value=await attachment.readReceipt(input)
   }
   else if(method==='prepare'){
    if(!taskConsent||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['requestId','goal','channelId','agentId','context'].includes(key))||
     !/^[A-Za-z0-9_-]{8,80}$/.test(input.requestId)||typeof input.goal!=='string'||!input.goal.trim()||input.goal.length>2000||
     !['channelId','agentId'].every(key=>typeof input[key]==='string'&&input[key].length>0&&input[key].length<=128)||input.context!==undefined&&!/^[a-f0-9]{64}$/.test(input.context))throw Error('invalid_computer_task')
    input=structuredClone(input);const controller=new AbortController();preparing={requestId:input.requestId,controller}
    try{
     taskConsent.begin(input)
     const pair=await session.connect({requestId:input.requestId})
     if(controller.signal.aborted)throw Error('computer_session_cancelled')
     const state=await session.start({...input,pairingCredential:pair.pairingCredential})
     if(controller.signal.aborted)throw Error('computer_session_cancelled')
     value={...state,pairingCredential:pair.pairingCredential}
    }finally{taskConsent.end();preparing=null}
   }
   else if(method==='connect')value=await session.connect(input)
   else if(method==='start')value=await session.start(input)
   else if(method==='stop'){
    if(preparing&&(input===undefined||input?.requestId===preparing.requestId)){preparing.controller.abort();taskConsent?.end()}
    value=input===undefined?session.stop():session.stopForRequest(input)
    if(value.stopMatched===true)toolRun({phase:'stopped',status:'completed',traceId:deliveryTrace(input.requestId)})
   }
   else if(method==='apps')value=await session.apps(input?.id)
   else if(method==='windows')value=await session.windows(input?.id,input?.app)
   else if(method==='launch')value=await session.launch(input?.id,input?.app)
   else if(method==='observe')value=await session.observe(input?.id,input?.app)
   else if(method==='act')value=await session.act(input?.id,input?.action)
   else if(method==='computerUseStatus')value=computerUse?await computerUse.status(input):{available:false,state:'unavailable',reason:'unavailable',enabled:false}
   else if(method==='computerUseObserve')value=computerUse?await computerUse.observe(input):{ok:false,error:'unavailable'}
   else if(method==='computerUseRunStep')value=computerUse?await computerUse.runStep(input):{ok:false,error:'unavailable',delivered:false}
   else if(method==='computerUseCancel')value=computerUse?await computerUse.cancel(input):{ok:false,error:'unavailable',state:'unavailable'}
   else return {ok:false,error:'unknown_computer_tool'}
   return {ok:true,value}
  }catch(error){const code=String(error?.message??'');return {ok:false,error:/^[a-z_]{1,64}$/.test(code)?code:'computer_unavailable'}}
 })
 const computerUseHandle=channel=>ipcMain.handle(channel,async(event,input)=>{
  if(!trusted(event))return {ok:false,error:'untrusted_surface'}
  if(!computerUse)return channel==='computer-use:status'?{ok:true,value:{available:false,state:'unavailable',reason:'unavailable',enabled:false}}:{ok:false,error:'unavailable'}
  try{
   if(channel==='computer-use:status')return {ok:true,value:await computerUse.status(input)}
   if(channel==='computer-use:observe')return await computerUse.observe(input)
   if(channel==='computer-use:cancel')return await computerUse.cancel(input)
   return await computerUse.runStep(input)
  }catch(error){const code=String(error?.message??'');return {ok:false,error:/^[a-z_]{1,64}$/.test(code)?code:'unavailable'}}
 })
 for(const channel of COMPUTER_USE_CHANNELS)computerUseHandle(channel)
 const revoke=()=>{preparing?.controller.abort();taskConsent?.end();void computerUse?.cancel?.();return session.stop()}
 const navigation=(_event,_url,_inPlace,isMainFrame)=>{if(isMainFrame)revoke()}
 contents.on('did-start-navigation',navigation)
 contents.on('render-process-gone',revoke)
 window.once('closed',revoke)
 return {session,async dispose(){revoke();const closing=session.close();try{ipcMain.removeHandler('tarx:computer');for(const channel of COMPUTER_USE_CHANNELS)ipcMain.removeHandler(channel);contents.removeListener('did-start-navigation',navigation);contents.removeListener('render-process-gone',revoke)}finally{await closing}}}
}
module.exports={installComputerIPC,COMPUTER_USE_CHANNELS}
