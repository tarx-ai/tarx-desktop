'use strict'

const SESSION_MS = 10 * 60 * 1000
const {createHash}=require('node:crypto')
const {computerTransportInput}=require('./computer-transport.cjs')
const REQUEST_ID = /^[A-Za-z0-9_-]{8,80}$/
const SUBJECT_ID = /^tvs_[a-f0-9]{32}$/
const INSTALL_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const SESSION_ID = /^wrun_[0-9A-Z]{20,32}$/
const text = (v,max=2000) => typeof v === 'string' && v.trim() && v.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)
const object = v => v && typeof v === 'object' && !Array.isArray(v)

/** Whole-computer session. App selection is live, never a browser allowlist.
 * Native consent and the core's per-action policy remain separate authorities.
 * Observations and task text are memory-only; this host never calls a provider. */
function grantInputs(host) {
  if (!host || !host.artifacts || typeof host.artifacts !== 'object' || Array.isArray(host.artifacts)) return null
  if (typeof host.artifacts.coreSource !== 'string' || !/^[a-f0-9]{40}$/.test(host.artifacts.coreSource)) return null
  if (!REQUEST_ID.test(host.requestId) || !SUBJECT_ID.test(host.subjectId) || !INSTALL_ID.test(host.installId)) return null
  return host
}
function hasSessionPrerequisites(host,pinned) {
 return Boolean(grantInputs(host)&&pinned&&typeof pinned.issueNativeHostGrant==='function'&&
  typeof pinned.createComputerHostConsent==='function'&&typeof pinned.serve==='function')
}

function createComputerSession({loadCore,approve,isAccessible,now=Date.now,onChange=()=>{},host=null,runtime=null,loadRuntime=null,attachment=null}) {
 let current=null,latest=null,pending=false,generation=0,expiry=null,closed=false,core=null,loading=null
 let activeHost=null,operation=null,cleanupError=null,closing=null,taskController=null,pendingRequestId=null
 const cleanups=new Set()
 const view=()=>({scope:'computer',state:closed?'unavailable':current?'active':'idle',
  sessionId:current?.id??null,expiresAt:current?.expiresAt??null,actions:current?.actions??0,channelId:current?.channelId??null,agentId:current?.agentId??null,
  taskBinding:current?.taskBinding?{...current.taskBinding}:null})
 function failedCleanup(error){cleanupError??=Error('computer_cleanup_failed',{cause:error})}
 function releaseHost(owned){
  if(!owned)return
  if(activeHost===owned)activeHost=null
  if(owned.sessionId&&!owned.revoked){
   try{owned.consent.revoke(owned.sessionId);owned.revoked=true}catch(error){failedCleanup(error)}
  }
  if(owned.listener&&!owned.closing){
   // Retain the owned listener until close settles, without making Stop async.
   owned.closing=Promise.resolve().then(()=>owned.listener.close()).catch(failedCleanup)
   cleanups.add(owned.closing);owned.closing.then(()=>cleanups.delete(owned.closing))
  }
 }
 async function drainCleanup(){while(cleanups.size)await Promise.all([...cleanups]);if(cleanupError)throw cleanupError}
 function stop(){
  generation++;current=null;latest=null;clearTimeout(expiry);expiry=null
  taskController?.abort();taskController=null
  pendingRequestId=null
  releaseHost(activeHost)
  try{core?.cancel?.()}catch(error){failedCleanup(error)}
  onChange(view());return view()
 }
 function live(id){if(closed||!current||current.id!==id||now()>=current.expiresAt){if(current&&now()>=current.expiresAt)stop();throw Error('computer_session_required')}if(!isAccessible()){stop();throw Error('accessibility_required')}return current}
 async function authorizedLive(id){
  const state=live(id)
  if(typeof state.stillAuthorized!=='function')return state
  let timer
  try{
   const allowed=await Promise.race([Promise.resolve().then(state.stillAuthorized),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),1000)})])
   if(allowed!==true){stop();throw Error('computer_session_required')}
   return live(id)
  }catch(error){if(current?.id===id)stop();throw error}finally{clearTimeout(timer)}
 }
 async function getCore(){
  if(closed)throw Error('computer_unavailable')
  if(!loading)loading=Promise.resolve().then(loadCore).then(async loaded=>{
   if(closed){await loaded.close?.();throw Error('computer_unavailable')}
   core=loaded;return loaded
  }).catch(error=>{loading=null;throw error})
  return loading
 }
 async function sessionPrerequisites(){
  const ready=grantInputs(host)
  if(!ready)return null
  let pinned=runtime
  try{if(!pinned&&loadRuntime)pinned=await loadRuntime()}catch{return null}
  return hasSessionPrerequisites(ready,pinned)?{ready,pinned}:null
 }
 async function serial(run){if(pending)throw Error('computer_busy');pending=true;try{operation=Promise.resolve().then(run);return await operation}finally{operation=null;pending=false;pendingRequestId=null;if(!current){taskController?.abort();taskController=null}}}
 async function appIdentity(c,app){
  if(!text(app,200))throw Error('invalid_app')
  const apps=await c.ad.listApps(app);const matches=apps.filter(a=>a.name===app||a.bundle_id===app)
  if(matches.length!==1||!Number.isInteger(matches[0].pid))throw Error('app_identity_unavailable')
  return {app:matches[0].name,pid:matches[0].pid}
 }
 async function sameApp(c,identity){const fresh=await appIdentity(c,identity.app);if(fresh.pid!==identity.pid)throw Error('app_identity_changed')}
 return {
  async status(){let available=false,unavailableReason=null;try{await getCore();if(attachment){const state=await attachment.status();available=!closed&&state.available===true;unavailableReason=state.reason??null}else{const prerequisites=await sessionPrerequisites();available=!closed&&Boolean(prerequisites)}}catch{}const accessibility=isAccessible();if(current&&(!accessibility||now()>=current.expiresAt))stop();if(current)try{await authorizedLive(current.id)}catch{}return {...view(),available,accessibility,...(unavailableReason?{unavailableReason}:{})}},
  async connect(input){return serial(async()=>{
   if(closed||!attachment?.connect||!object(input)||Object.keys(input).join(',')!=='requestId'||!REQUEST_ID.test(input.requestId)||current)throw Error('invalid_computer_task')
   if(cleanupError)throw cleanupError
   if(cleanups.size)throw Error('computer_cleanup_pending')
   const version=generation;taskController=new AbortController();pendingRequestId=input.requestId
   const pair=await attachment.connect({signal:taskController.signal,approve:signal=>approve({kind:'pairing',scope:'computer',signal})})
   if(closed||generation!==version){await pair.revoke();throw Error('computer_session_cancelled')}
   return {pairingCredential:pair.pairingCredential}
  })},
  async start(input){return serial(async()=>{
   const allowed=attachment?['goal','channelId','agentId','pairingCredential','context','requestId']:['goal','channelId','agentId']
   if(closed||!object(input)||Object.keys(input).some(k=>!allowed.includes(k))||!text(input.goal)||!text(input.channelId,128)||!text(input.agentId,128)||
    (attachment&&(!/^tpc_[a-f0-9]{64}$/.test(input.pairingCredential)||input.context!==undefined&&!/^[a-f0-9]{64}$/.test(input.context)||input.requestId!==undefined&&!REQUEST_ID.test(input.requestId))))throw Error('invalid_computer_task')
   input=structuredClone(input)
   input.goal=input.goal.trim()
   if(current)throw Error('computer_session_active')
   if(cleanupError)throw cleanupError
   if(cleanups.size)throw Error('computer_cleanup_pending')
   const version=generation
   const check=()=>{if(closed||generation!==version)throw Error('computer_session_cancelled')}
   taskController=new AbortController()
   pendingRequestId=input.requestId??null
   await getCore();check();if(!isAccessible())throw Error('accessibility_required')
   const permission=details=>approve({kind:'session',goal:input.goal,scope:'computer',signal:details?.signal??taskController.signal,...(details?.planningRoute==='supercomputer'?{planningRoute:'supercomputer'}:{})})
   const prepared=attachment?await attachment.prepare(input,{signal:taskController.signal,approve:permission}):null
   check()
   if(!attachment&&!await permission())throw Error('computer_permission_denied')
   check()
   const material=prepared??await sessionPrerequisites()
   check()
   const idle=()=>{onChange(view());return view()}
   if(!material)return idle()
   const {ready,pinned}=material
   if(!hasSessionPrerequisites(ready,pinned))throw Error('computer_runtime_unavailable')
   let issued=null,owned=null,committed=false
   try{
    const consent=pinned.createComputerHostConsent()
    if(typeof consent?.revoke!=='function')return idle()
    owned={consent,sessionId:null,listener:null,revoked:false,closing:null};activeHost=owned
    issued=await pinned.issueNativeHostGrant({
     artifacts:ready.artifacts,consent,
     request:{request_id:ready.requestId,channel_id:input.channelId,agent_id:input.agentId,goal:input.goal,...(ready.context?{context:ready.context}:{})},
     subject_id:ready.subjectId,install_id:ready.installId,actions:ready.actions,scope:ready.scope,
     expires_at:ready.expiresAt,max_steps:ready.maxSteps,timeout_ms:ready.timeoutMs,
     ...(typeof ready.stillAuthorized==='function'?{stillAuthorized:ready.stillAuthorized}:{}),
    })
    owned.sessionId=issued?.session_id??null
    check()
    if(!issued||!SESSION_ID.test(issued.session_id)||!Number.isFinite(issued.expires_at)||issued.expires_at<=now())return idle()
    const served=await pinned.serve({artifacts:ready.artifacts,consent,args:ready.serveArgs})
    owned.listener=served?.listener??null
    check()
    if(typeof owned.listener?.close!=='function'||issued.expires_at<=now()||!isAccessible())return idle()
    // ComputerSession returns the intent, not request_id. The request ID is
    // retained from the native host's exact grant request, never a renderer ID.
    const taskBinding=typeof issued.intent_sha256==='string'&&/^[a-f0-9]{64}$/.test(issued.intent_sha256)?
     {requestId:ready.requestId,intentSHA256:issued.intent_sha256}:null
    current={id:issued.session_id,expiresAt:issued.expires_at,actions:0,channelId:input.channelId,agentId:input.agentId,taskBinding,stillAuthorized:ready.stillAuthorized,browserRequestId:input.requestId??null,nativeIdentity:{subjectId:ready.subjectId,installId:ready.installId}}
    expiry=setTimeout(stop,Math.max(1,issued.expires_at-now()));expiry.unref?.();committed=true;onChange(view());return view()
   }catch(error){check();return idle()}
   finally{if(!committed){releaseHost(owned);await drainCleanup()}}
  })},
  async request(input){
   input=computerTransportInput(input)
   const state=await authorizedLive(current?.id),r=input.request
   if(!state.taskBinding||typeof attachment?.pairedRequest!=='function')throw Error('computer_session_required')
   if(r.action==='submit'){
    const t=r.task,intent=createHash('sha256').update(JSON.stringify([t.request_id,t.session_id,t.channel_id,t.agent_id,t.goal,t.context??''])).digest('hex')
    if(t.request_id!==state.taskBinding.requestId||t.session_id!==state.id||t.channel_id!==state.channelId||t.agent_id!==state.agentId||intent!==state.taskBinding.intentSHA256)throw Error('computer_task_binding_mismatch')
   }else if(r.action!=='capabilities'&&r.request_id!==state.taskBinding.requestId)throw Error('computer_task_binding_mismatch')
   const reply=await attachment.pairedRequest(input,{identity:state.nativeIdentity,signal:taskController?.signal,stillAuthorized:async()=>{try{return await authorizedLive(state.id)===state}catch{return false}}})
   await authorizedLive(state.id);return reply
  },
  async apps(id){return serial(async()=>{await authorizedLive(id);const c=await getCore();const apps=await c.ad.listApps();await authorizedLive(id);return apps.map(({name,pid,bundle_id})=>({name,pid,bundle_id}))})},
  async windows(id,app){return serial(async()=>{await authorizedLive(id);const c=await getCore(),identity=await appIdentity(c,app);const windows=await c.ad.listWindows(identity.app);await authorizedLive(id);return windows})},
  async launch(id,app){return serial(async()=>{
   await authorizedLive(id);if(!text(app,200)||app.startsWith('-'))throw Error('invalid_app')
   const c=await getCore()
   if(!await approve({kind:'action',app,command:'open',target:app,text:'',category:'external'}))throw Error('computer_permission_denied')
   await authorizedLive(id);latest=null
   await c.ad.exec(['launch',app,'--timeout','5000'],{timeoutMs:6000});await authorizedLive(id)
   return {delivered:true,verified:false}
  })},
  async observe(id,app){return serial(async()=>{
   await authorizedLive(id);const c=await getCore(),identity=await appIdentity(c,app);latest=null
   const snapshot=await c.ad.snapshot(identity.app,{maxDepth:30});await authorizedLive(id);await sameApp(c,identity)
   if(!snapshot?.snapshot_id||!snapshot.tree)throw Error('observation_unavailable')
   latest={identity,snapshot,at:now(),sessionId:id};return snapshot
  })},
  async act(id,input){return serial(async()=>{
   await authorizedLive(id);if(!object(input)||Object.keys(input).some(k=>!['command','ref','text','value','combo'].includes(k)))throw Error('invalid_computer_action')
   const observed=latest;latest=null
   if(!observed||observed.sessionId!==id||now()-observed.at>15000)throw Error('fresh_observation_required')
   const c=await getCore();await sameApp(c,observed.identity)
   const plan=c.buildActionArgv(input,observed.snapshot,observed.identity.app)
   if(!plan.ok)throw Error('computer_action_rejected')
   if(plan.risk.level==='high'&&!await approve({kind:'action',app:observed.identity.app,command:input.command,
    target:plan.node?.name??'',text:input.text??input.value??input.combo??'',category:plan.risk.category}))throw Error('computer_permission_denied')
   await authorizedLive(id);await sameApp(c,observed.identity);await authorizedLive(id)
   if(now()-observed.at>15000)throw Error('fresh_observation_required')
   // Consume the observation before dispatch. Neither errors nor cancellation replay.
   await c.ad.act(plan.argv,5000);const state=await authorizedLive(id);state.actions++;onChange(view())
   return {delivered:true,verified:false,actions:state.actions}
  })},
  stop,
  stopForRequest(input){
   if(!object(input)||Object.keys(input).join(',')!=='requestId'||!REQUEST_ID.test(input.requestId))throw Error('invalid_computer_task')
   const matched=pendingRequestId===input.requestId||current?.browserRequestId===input.requestId
   return {...(matched?stop():view()),stopMatched:matched}
  },
  close(){
   if(!closing)closing=(async()=>{
    closed=true;stop();await operation?.catch(()=>{});await loading?.catch(()=>{})
    try{await drainCleanup()}finally{try{await attachment?.close?.()}finally{await core?.close?.()}}
   })()
   return closing
  },
 }
}
module.exports={createComputerSession,SESSION_MS}
