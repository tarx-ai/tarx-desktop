'use strict'
const path=require('node:path')
const {randomBytes}=require('node:crypto')
const {createHash}=require('node:crypto')
const fs=require('node:fs/promises')
const {homedir}=require('node:os')
const {pathToFileURL}=require('node:url')
const {inspectBundledComputerCore}=require('./computer-core.cjs')
const {inspectBundledComputerRuntime}=require('./computer-runtime.cjs')
const {receiptReadInput,readInstallIdentity,readVerifiedComputerReceipt}=require('./computer-receipts.cjs')
const {ackDaemonReceipt}=require('./daemon-receipt.cjs')
const {deliveryTrace}=require('./tool-run-journal.cjs')
const {computerTransportInput,requestOwnedComputerListener}=require('./computer-transport.cjs')

async function loadNativeRuntime(directory){
 const [consent,pairing,entry,planner,executor]=await Promise.all(['tarx-computer-consent.ts','tarx-browser-pairing.ts','tarx-runtime-entry.ts','tarx-computer-planner.ts','tarx-computer-executor.ts']
  .map(name=>import(pathToFileURL(path.join(directory,name)).href)))
 if(['prepareNativeHostTask','issueNativeHostGrant','createComputerHostConsent'].some(name=>typeof consent[name]!=='function')||
    typeof pairing.createFilePairStore!=='function'||typeof pairing.pairingCredentialTaskAccess!=='function'||typeof entry.runRuntimeEntry!=='function')throw Error('computer_runtime_unavailable')
 return {...consent,createFilePairStore:pairing.createFilePairStore,pairingCredentialTaskAccess:pairing.pairingCredentialTaskAccess,runRuntimeEntry:entry.runRuntimeEntry,
  installIdentity:entry.installIdentity,createPairingChallenge:pairing.createPairingChallenge,approvePairingChallenge:pairing.approvePairingChallenge,claimPairing:pairing.claimPairing,revokePairing:pairing.revokePairing,
  resolveNativeAccountAccess:executor.resolveNativeAccountAccess,createSupercomputerPlannerClient:planner.createSupercomputerPlannerClient,createLoopbackPlannerClient:planner.createLoopbackPlannerClient,parseNativeScopeProposal:planner.parseNativeScopeProposal}
}

async function waitFor(read,signal,timeout){
 const stop=AbortSignal.any([AbortSignal.timeout(timeout),...(signal?[signal]:[])])
 let abort
 try{
  if(stop.aborted)throw Error('computer_session_cancelled')
  return await Promise.race([Promise.resolve().then(()=>read(stop)),new Promise((_,reject)=>{
   abort=()=>reject(Error('computer_session_cancelled'));stop.addEventListener('abort',abort,{once:true})
  })])
 }finally{if(abort)stop.removeEventListener('abort',abort)}
}

/** Main-process composition only. No renderer path, identity, scope or session
 * is accepted. Inspection/preparation neither listen nor grant permission.
 * A real native scope producer is required: this module does not turn a goal
 * into a scripted test, infer a success check, or configure a model endpoint. */
function createBundledComputerAttachment({resourcesPath,stateDirectory,resolveScope=null,port=3270,daemon=null,reviewBrowserTask=null,onCursorState,
 loadCredential=()=>fs.readFile(path.join(homedir(),'.tarx','state','chat-key'),'utf8'),
 inspectCore=inspectBundledComputerCore,inspectRuntime=inspectBundledComputerRuntime,loadRuntime=loadNativeRuntime,now=Date.now,toolRun=()=>{}}){
 if(!path.isAbsolute(stateDirectory)||!Number.isInteger(port)||port<0||port>65535)throw Error('computer_runtime_unavailable')
 let loading=null,closed=false,owned=null,closing=null,starting=null,cleanupError=null,connecting=null
 const ownedPairs=new Map()
 const ownedReceiptPairs=new Set()
 const accountBySession=new Map()
 const lifetime=new AbortController()
 let bridgeStart=null,bridge=null,browserTask=null
 async function resources(){
  if(closed)throw Error('computer_unavailable')
  if(!loading)loading=(async()=>{
   const [core,payload]=await Promise.all([inspectCore(resourcesPath),inspectRuntime(resourcesPath)])
   if(!core.workerCompatible)throw Error('computer_runtime_unavailable')
   const runtime=await loadRuntime(payload.runtimeDirectory)
   if(payload.planner?.route==='supercomputer'&&[runtime.createSupercomputerPlannerClient,runtime.resolveNativeAccountAccess].some(value=>typeof value!=='function'))throw Error('computer_runtime_unavailable')
   if(closed)throw Error('computer_unavailable')
   return {runtime,planner:payload.planner,artifacts:{coreSource:core.coreSource,coreDirectory:core.coreDirectory,files:core.files,adapter:core.adapter,node:payload.node,...(payload.cursor?{cursor:payload.cursor}:{})}}
  })().catch(error=>{loading=null;throw error})
  return loading
 }
 async function prepareBrowser({identity,request,paired,signal:callerSignal}){
  if(closed||!bridge||browserTask||owned||connecting||starting||closing||cleanupError||!identity.task_scopes.includes('computer_use')||
     request.context!==undefined&&!/^[a-f0-9]{64}$/.test(request.context))return null
  const task={identity,requestId:request.request_id}
  browserTask=task
  let session=null,handedOff=false
  const signal=AbortSignal.any([callerSignal,lifetime.signal])
  const release=status=>{
   if(session){bridge?.consent.revoke(session.session_id);accountBySession.delete(session.session_id)}
   if(browserTask===task)browserTask=null
   if(status==='cancelled')toolRun({phase:'stopped',status:'completed',traceId:deliveryTrace(request.request_id)})
  }
  const authorized=async()=>!closed&&await paired()
  const check=async()=>{if(signal.aborted||!await authorized()||signal.aborted)throw Error('computer_session_cancelled')}
  try{
   const {runtime:pinned,artifacts,planner}=await resources()
   if(planner?.route!=='supercomputer'||typeof resolveScope!=='function'||resolveScope.ready&&!await resolveScope.ready({planner,pinned}))return null
   if(await pinned.installIdentity(stateDirectory)!==identity.install_id)return null
   const accountAccess=async accessSignal=>{
    if(accessSignal?.aborted||!await authorized())throw Error('computer_session_cancelled')
    const access=await pinned.resolveNativeAccountAccess({subject_id:identity.subject_id,loadCredential,signal:accessSignal})
    if(accessSignal?.aborted||access?.subject_id!==identity.subject_id||!await authorized())throw Error('native_sign_in_required')
    return access
   }
   await check()
   // Verify the account on this Mac before surfacing a browser-supplied goal.
   await waitFor(accountAccess,signal,6000)
   const traceId=deliveryTrace(request.request_id)
   const scope=await reviewBrowserTask(request,signal,async()=>{
    await check()
    toolRun({phase:'consent',status:'completed',traceId})
    return resolveScope(Object.freeze({...request}),{signal,planner,pinned,stillAuthorized:authorized,
     dataConsent:'goal_and_scoped_controls',resolveAccountAccess:()=>accountAccess(signal)})
   })
   await check()
   if(!scope)return null
   toolRun({phase:'planned',status:'completed',traceId})
   session=await pinned.issueNativeHostGrant({artifacts,consent:bridge.consent,request,subject_id:identity.subject_id,
    install_id:identity.install_id,actions:scope.actions,scope,expires_at:now()+60000,max_steps:8,timeout_ms:45000,
    stillAuthorized:async()=>!signal.aborted&&await authorized()})
   await check()
   if(!session)return null
   accountBySession.set(session.session_id,accountAccess)
   handedOff=true
   return {session,release}
  }finally{if(!handedOff)release()}
 }
 function startBridge(){
  if(!reviewBrowserTask||closed)return Promise.resolve(null)
  if(!bridgeStart)bridgeStart=(async()=>{
   const {runtime:pinned,artifacts}=await resources()
   if(closed)return null
   const consent=pinned.createComputerHostConsent()
   const served=await pinned.runRuntimeEntry(['serve-computer','--state-dir',stateDirectory,'--port',String(port)],{
    computerHost:{artifacts,consent,prepareBrowser,onCursorState,async resolveAccountAccess(run){
     const resolve=accountBySession.get(run.session.session_id)
     if(!resolve)throw Error('computer_session_cancelled')
     return resolve(run.signal)
    }},
   })
   if(typeof served?.listener?.close!=='function')throw Error('computer_runtime_unavailable')
   if(closed||served.address?.host!=='127.0.0.1'||served.browser_bridge?.host!=='127.0.0.1'||
      port!==0&&(served.address.port!==port||served.browser_bridge.port!==3271)){
    await served.listener.close()
    if(closed)return null
    throw Error('computer_runtime_unavailable')
   }
   bridge={...served,consent}
   toolRun({phase:'listener_start',status:'completed'})
   return {address:served.address,browserBridge:served.browser_bridge}
  })().catch(error=>{toolRun({phase:'listener_start',status:'failed',failure:'computer_runtime_unavailable'});throw error})
  return bridgeStart
 }
 return {
  startBridge,
  stopBrowserTask(){
   if(browserTask&&bridge?.cancelComputerTask)return bridge.cancelComputerTask(browserTask.identity,browserTask.requestId)
  },
  async connect({signal:callerSignal,approve}){
   const signal=AbortSignal.any([lifetime.signal,...(callerSignal?[callerSignal]:[])])
   if(reviewBrowserTask)await startBridge()
   if(closed||owned||starting||closing||connecting||cleanupError||browserTask||reviewBrowserTask&&!bridge)throw Error('computer_runtime_unavailable')
   connecting=(async()=>{
    const material=await resources(),pinned=material.runtime
    if(typeof resolveScope!=='function'||resolveScope.ready&&!await resolveScope.ready({planner:material.planner,pinned}))throw Error('native_planner_unconfigured')
    const names=['installIdentity','createPairingChallenge','approvePairingChallenge','claimPairing','revokePairing']
    if(names.some(name=>typeof pinned[name]!=='function'))throw Error('computer_runtime_unavailable')
    const check=()=>{if(closed||signal?.aborted)throw Error('computer_session_cancelled')}
    // Human review gets four minutes; no pairing or execution exists while waiting.
    // The outer prepare deadline remains 270 seconds; runtime grants keep their own limits.
    check();if(!await waitFor(approve,signal,240000))throw Error('computer_permission_denied');check()
    const store=pinned.createFilePairStore(path.join(stateDirectory,'pairs.json'))
    let pairHash=null,committed=false
    try{
     const install=await pinned.installIdentity(stateDirectory);check()
     const challenge=await pinned.createPairingChallenge({store,install_id:install,
      loadCredential,
      fetcher:(url,options={})=>fetch(url,{...options,signal:AbortSignal.any([AbortSignal.timeout(5000),...(signal?[signal]:[]),...(options.signal?[options.signal]:[])])})})
     if(challenge?.ok!==true||!/^[a-f0-9]{64}$/.test(challenge.challenge))throw Error('native_sign_in_required')
     pairHash=createHash('sha256').update(challenge.challenge).digest('hex');check()
     if(!await pinned.approvePairingChallenge(challenge.challenge,store,now(),['computer_use']))throw Error('native_connection_unavailable')
     check()
     const claimed=await pinned.claimPairing({challenge:challenge.challenge,origin:'https://www.tarx.com',allowedOrigins:new Set(['https://www.tarx.com']),store,now:now()})
     check();if(claimed?.ok!==true||!/^tpc_[a-f0-9]{64}$/.test(claimed.pairing_credential))throw Error('native_connection_unavailable')
     const receiptPair=createHash('sha256').update(claimed.pairing_credential).digest('hex')
     let revoked=false,revoking=null
     const revoke=async()=>{
      if(revoked)return
      if(!revoking)revoking=Promise.resolve().then(()=>pinned.revokePairing(pairHash,store)).then(()=>{revoked=true;ownedPairs.delete(pairHash);ownedReceiptPairs.delete(receiptPair)})
       .catch(error=>{cleanupError??=error;throw error}).finally(()=>{revoking=null})
      await revoking
     }
     ownedPairs.set(pairHash,revoke);ownedReceiptPairs.add(receiptPair);committed=true
     return {pairingCredential:claimed.pairing_credential,revoke}
    }finally{if(pairHash&&!committed)try{await pinned.revokePairing(pairHash,store)}catch(error){cleanupError??=error;throw error}}
   })()
   try{return await connecting}finally{connecting=null}
  },
  async status(){
   try{const material=await resources();if(closed)throw Error('computer_unavailable')
    if(reviewBrowserTask&&!await startBridge())throw Error('computer_runtime_unavailable')
    if(resolveScope?.ready&&!await resolveScope.ready({planner:material.planner,pinned:material.runtime}))return {available:false,reason:'native_planner_unconfigured'}
    return {available:typeof resolveScope==='function',reason:typeof resolveScope==='function'?null:'native_task_scope_required'}
   }catch{return {available:false,reason:'computer_runtime_unavailable'}}
  },
  async readReceipt(input){
   input=receiptReadInput(input)
   const began=performance.now()
   try {
   // Receipt history survives restart. It does not depend on the pairing that
   // close() correctly revokes, and this path never opens a listener or grant.
   if(closed||cleanupError||connecting||closing)throw Error('computer_receipt_connection_required')
   const {runtime:pinned,artifacts}=await resources()
   if(typeof pinned.resolveNativeAccountAccess!=='function')throw Error('computer_receipt_unavailable')
   const {install_id}=await readInstallIdentity(stateDirectory)
   let verifiedSubject=null
   const verifySubject=async subjectId=>{
    if(closed||cleanupError||lifetime.signal.aborted)return false
    const access=await waitFor(signal=>pinned.resolveNativeAccountAccess({subject_id:subjectId,loadCredential,signal}),lifetime.signal,6000)
    if(closed||cleanupError||lifetime.signal.aborted||access?.subject_id!==subjectId)return false
    verifiedSubject=subjectId
    return true
   }
   const receipt=await readVerifiedComputerReceipt({stateDirectory,identity:{install_id},channelId:input.channelId,agentId:input.agentId,requestId:input.requestId,coreSource:artifacts.coreSource,verifySubject,
    stillAuthorized:async subjectId=>{
     if(closed||cleanupError||lifetime.signal.aborted||!verifiedSubject||subjectId!==verifiedSubject)return false
     const fresh=await waitFor(signal=>pinned.resolveNativeAccountAccess({subject_id:verifiedSubject,loadCredential,signal}),lifetime.signal,6000)
     if(closed||cleanupError||lifetime.signal.aborted||fresh?.subject_id!==verifiedSubject)return false
     return (await readInstallIdentity(stateDirectory)).install_id===install_id
    }})
   // The ledger read is authoritative; the daemon outbox is delivery tracking.
   // A stopped daemon must not turn a verified receipt into an error.
   const traceId=deliveryTrace(receipt.request_id)
   toolRun({phase:'receipt_read',status:'completed',verified:true,traceId,durationMs:Math.round(performance.now()-began)})
   const daemonTarget = daemon ? daemon.target : { stateDirectory: path.join(stateDirectory, '..', 'daemon') }
   if (daemonTarget) void ackDaemonReceipt({...daemonTarget,requestId:receipt.request_id,channelId:receipt.channel_id,agentId:receipt.agent_id,
    onToken:present=>toolRun({phase:'token_read',status:present?'completed':'failed',failure:'daemon_token_unavailable',traceId}),
   }).then(delivered=>{
    if (!daemon) toolRun({phase:'delivery_ack',status:delivered?'completed':'failed',failure:'delivery_ack_failed',traceId})
   })
   return receipt
   } catch(error) {
    toolRun({phase:'receipt_read',status:'failed',failure:error?.message,traceId:deliveryTrace(input.requestId),durationMs:Math.round(performance.now()-began)})
    throw error
   }
  },
  async pairedRequest(input,{identity,signal,stillAuthorized}={}){
   input=computerTransportInput(input)
   const listener=owned,pair=createHash('sha256').update(input.bearer).digest('hex')
   const check=async()=>{
    if(closed||closing||cleanupError||!listener||owned!==listener||!ownedReceiptPairs.has(pair)||signal?.aborted||typeof stillAuthorized!=='function'||!await stillAuthorized())throw Error('computer_session_required')
    const {runtime:pinned}=await resources(),store=pinned.createFilePairStore(path.join(stateDirectory,'pairs.json'))
    const access=await waitFor(()=>pinned.pairingCredentialTaskAccess(input.bearer,store,now),signal,1000)
    if(!access?.task_scopes?.includes('computer_use')||access.subject_id!==identity?.subjectId||access.install_id!==identity?.installId)throw Error('computer_session_required')
   }
   await check()
   if(listener.address?.host!=='127.0.0.1'||port!==0&&listener.address?.port!==port)throw Error('computer_runtime_unavailable')
   const request = async request => {
    await check()
    return requestOwnedComputerListener({port:listener.address.port,bearer:input.bearer,request,signal})
   }
   const r = input.request
   let reply
   if (daemon && r.action === 'submit') {
    if (!await daemon.ready || !daemon.target) throw Error('computer_runtime_unavailable')
    reply = await daemon.task.submit(r.task, identity, signal, request)
   } else {
    if (r.action === 'cancel') daemon?.task.cancel(r.request_id, identity)
    reply = (r.action === 'read' ? daemon?.task.read(r.request_id, identity) : null) ?? await request(r)
   }
   await check();return reply
  },
  async prepare(input,{signal:callerSignal,approve}={}){
   const signal=AbortSignal.any([lifetime.signal,...(callerSignal?[callerSignal]:[])])
   if(reviewBrowserTask)await startBridge()
   if(closed||cleanupError||owned||closing||starting||browserTask||reviewBrowserTask&&!bridge)throw Error('computer_runtime_unavailable')
   if(typeof resolveScope!=='function')throw Error('native_task_scope_required')
   if(typeof approve!=='function')throw Error('computer_permission_required')
   // Copy before the first await. The native producer validates the task and
   // resolves the principal from the existing claimed, scoped pairing store.
   const task={request_id:'desktop_'+randomBytes(16).toString('hex'),task:'computer_use',channel_id:input.channelId,agent_id:input.agentId,goal:input.goal,
    ...(input.context!==undefined?{context:input.context}:{})}
   const pairingCredential=input.pairingCredential
   const {runtime:pinned,artifacts,planner}=await resources()
   if(resolveScope.ready&&!await resolveScope.ready({planner,pinned}))throw Error('native_planner_unconfigured')
   if(closed||signal?.aborted)throw Error('computer_session_cancelled')
   const pairStore=pinned.createFilePairStore(path.join(stateDirectory,'pairs.json'))
   const identity=()=>waitFor(()=>pinned.pairingCredentialTaskAccess(pairingCredential,pairStore,now),signal,1000)
   const first=await identity()
   if(!first?.task_scopes?.includes('computer_use'))throw Error('computer_task_not_prepared')
   // Human consent is outside the producer's short discovery deadline. It
   // grants no session. Stop/quit discard even a later native dialog response.
   const remote=planner?.route==='supercomputer'
   if(remote&&typeof pinned.resolveNativeAccountAccess!=='function')throw Error('native_sign_in_required')
   if(!await waitFor(stop=>approve({signal:stop,...(remote?{planningRoute:'supercomputer'}:{})}),signal,90000))throw Error('computer_permission_denied')
   if(closed||signal?.aborted)throw Error('computer_session_cancelled')
   const traceId=deliveryTrace(task.request_id)
   toolRun({phase:'consent',status:'completed',traceId})
   const samePrincipal=fresh=>fresh&&fresh.subject_id===first.subject_id&&fresh.install_id===first.install_id&&fresh.task_scopes?.includes('computer_use')
   if(!samePrincipal(await identity()))throw Error('computer_task_not_prepared')
   // Human window/scope confirmation is outside the preparer's ten-second
   // artifact/identity deadline. It can observe/propose but cannot issue a grant.
   const accountAccess=async accessSignal=>{
    if(closed||accessSignal?.aborted||!samePrincipal(await identity()))throw Error('computer_session_cancelled')
    const access=await pinned.resolveNativeAccountAccess({subject_id:first.subject_id,loadCredential,signal:accessSignal})
    if(closed||accessSignal?.aborted||!samePrincipal(await identity())||access?.subject_id!==first.subject_id)throw Error('native_sign_in_required')
    return access
   }
   const scope=structuredClone(await waitFor(stop=>resolveScope(Object.freeze({...task}),{signal:stop,planner,pinned,stillAuthorized:async()=>samePrincipal(await identity()),
    ...(remote?{dataConsent:'goal_and_scoped_controls',resolveAccountAccess:()=>accountAccess(stop)}:{})}),signal,180000))
   if(!samePrincipal(await identity()))throw Error('computer_task_not_prepared')
   toolRun({phase:'planned',status:'completed',traceId})
   const prepared=await pinned.prepareNativeHostTask({pairStore,
    pairingCredential,task,artifacts,resolveScope:async request=>{
     if(closed||signal?.aborted||!samePrincipal(await identity()))throw Error('computer_session_cancelled')
     return structuredClone(scope)
    },
    expires_at:now()+60000,max_steps:8,timeout_ms:45000,signal})
   if(closed||signal?.aborted)throw Error('computer_session_cancelled')
   if(!prepared||prepared.execution_authorized!==false||prepared.grant.subject_id!==first.subject_id||prepared.grant.install_id!==first.install_id)throw Error('computer_task_not_prepared')
   const grant=prepared.grant
   const ready={artifacts:grant.artifacts,requestId:grant.request.request_id,subjectId:grant.subject_id,installId:grant.install_id,
    context:grant.request.context,actions:grant.actions,scope:grant.scope,expiresAt:grant.expires_at,maxSteps:grant.max_steps,timeoutMs:grant.timeout_ms,
    stillAuthorized:grant.stillAuthorized}
   let granted=null
   return {ready,pinned:{
    createComputerHostConsent:reviewBrowserTask?()=>bridge.consent:pinned.createComputerHostConsent,
    async issueNativeHostGrant(input){
     if(browserTask)return null
     granted=await pinned.issueNativeHostGrant(input)
     return granted
    },
    async serve(attachment){
     if(closed||owned||closing||starting||cleanupError||browserTask||signal?.aborted)throw Error('computer_runtime_unavailable')
     if(reviewBrowserTask){
      if(!bridge||!granted||!await grant.stillAuthorized()||closed||browserTask||signal?.aborted)throw Error('computer_session_cancelled')
      const sessionId=granted.session_id
      if(remote)accountBySession.set(sessionId,accountAccess)
      const wrapper={address:bridge.address,async close(){
       accountBySession.delete(sessionId)
       if(owned===wrapper)owned=null
      }}
      owned=wrapper
      return {listener:wrapper}
     }
     // Reserve before any asynchronous authority read or listener creation.
     starting=(async()=>{
      if(!await waitFor(()=>grant.stillAuthorized(),signal,1000)||closed||signal?.aborted)throw Error('computer_session_cancelled')
      const served=await pinned.runRuntimeEntry(['serve-computer','--state-dir',stateDirectory,'--port',String(port)],{computerHost:{artifacts,consent:attachment.consent,...(remote?{resolveAccountAccess:async run=>{
       const stored=await attachment.consent.authority.resolve(run.session.session_id)
       if(!stored||!['session_id','subject_id','install_id','channel_id','agent_id','intent_sha256','expires_at','max_steps','timeout_ms'].every(key=>stored[key]===run.session[key])||run.session.subject_id!==first.subject_id||run.session.install_id!==first.install_id||run.session.channel_id!==grant.request.channel_id||run.session.agent_id!==grant.request.agent_id||!await grant.stillAuthorized())throw Error('computer_session_cancelled')
       return accountAccess(run.signal)
      }}:{})}})
      const listener=served?.listener
      if(typeof listener?.close!=='function')throw Error('computer_runtime_unavailable')
      toolRun({phase:'listener_start',status:'completed',traceId})
      let stopped=null
     const wrapper={address:served.address,close:()=>stopped??=(closing=Promise.resolve().then(()=>listener.close()).then(()=>toolRun({phase:'listener_stop',status:'completed',traceId}))
       .catch(error=>{cleanupError=error;throw error}).finally(()=>{if(owned===wrapper)owned=null;closing=null}))}
      owned=wrapper
      if(closed||signal?.aborted){await wrapper.close();throw Error('computer_session_cancelled')}
      return {listener:wrapper}
     })()
     try{return await starting}finally{starting=null}
    },
   }}
  },
  close(){
   closed=true
   lifetime.abort()
   return (async()=>{
    await loading?.catch(()=>{});await connecting?.catch(()=>{});await starting?.catch(()=>{});await bridgeStart?.catch(()=>{})
    try{
     if(closing)await closing;else if(owned)await owned.close()
     if(bridge){await bridge.listener.close();bridge=null;toolRun({phase:'listener_stop',status:'completed'})}
    }finally{
     accountBySession.clear()
     const results=await Promise.allSettled([...ownedPairs.values()].map(revoke=>revoke()))
     if(results.some(result=>result.status==='rejected'))throw Error('computer_cleanup_failed')
    }
    if(cleanupError)throw cleanupError
   })()
  },
 }
}
module.exports={createBundledComputerAttachment,loadNativeRuntime}
