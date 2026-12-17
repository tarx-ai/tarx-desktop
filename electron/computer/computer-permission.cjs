'use strict'
const {randomBytes}=require('node:crypto')
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))

/** Host-owned child content in the conversation, isolated from the remote DOM.
 * No approval IPC, preload, second window, or remembered execution permission. */
function createNativeTaskConsent({WebContentsView,parent,listWindows,onPermission=()=>{},onDismiss=()=>{},now=Date.now}){
 let context=null,view=null,pending=null,approved=false,selected=null,generation=0,choosing=null,closed=false
 const current=token=>context===token&&token?.generation===generation&&!closed&&!parent.isDestroyed()
 const metadata=()=>pending?structuredClone(pending.metadata):null
 const publish=()=>onPermission(metadata())
 function safeBounds(value,height){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='height,width,x,y'||!Object.values(value).every(Number.isFinite))return null
  const viewport=parent.getContentBounds(),zoom=parent.webContents.getZoomFactor?.()??1
  if(zoom!==1||!Number.isFinite(viewport.width)||!Number.isFinite(viewport.height))return null
  const box=Object.fromEntries(Object.entries(value).map(([key,number])=>[key,Math.round(number)]))
  const left=viewport.width>=900?280:viewport.width>=640?72:12
  if(box.x<left||box.y<96||box.width<240||box.width>576||box.height!==height||box.x+box.width>viewport.width-12||box.y+box.height>viewport.height-80)return null
  return box
 }
 async function reveal(flight){
  if(!flight.loaded||!flight.bounds||flight.revealing||flight.shown)return
  flight.revealing=true
  try{
   const colors=flight.theme==='dark'?'--canvas:#0a0a0a;--bubble:#171717;--ink:rgba(255,255,255,.92);--field:#242424;--line:#555':'--canvas:#f7f7f7;--bubble:oklch(.91 0 0);--ink:oklch(.22 0 0);--field:#f7f7f7;--line:#888'
   await flight.view.webContents.insertCSS?.(':root{'+colors.split(';').map(rule=>rule+' !important').join(';')+'}',{cssOrigin:'user'})
   if(pending!==flight||!current(flight.context)||flight.signal?.aborted||view!==flight.view||!flight.bounds)return
   if(!safeBounds(flight.bounds,flight.metadata.height)){dispose('consent_layout_invalid');return}
   flight.view.setBounds(flight.bounds);flight.view.setVisible(true);flight.shown=true;flight.revealedAt=now();flight.view.webContents.focus()
  }catch{if(pending===flight)flight.finish(null,true)}
  finally{flight.revealing=false}
 }
 function layout(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['requestId','stageId','visible','bounds','theme'].includes(key))||typeof value.visible!=='boolean'||value.theme!==undefined&&!['light','dark'].includes(value.theme))throw Error('invalid_permission_layout')
  const flight=pending
  if(!flight||value.requestId!==flight.metadata.requestId||value.stageId!==flight.metadata.stageId||!current(flight.context))throw Error('stale_permission_layout')
  if(!value.visible){dispose('consent_layout_hidden');return {visible:false}}
  const bounds=safeBounds(value.bounds,flight.metadata.height)
  if(!bounds){dispose('consent_layout_invalid');throw Error('invalid_permission_layout')}
  if(flight.bounds&&JSON.stringify(bounds)!==JSON.stringify(flight.bounds)){dispose('consent_layout_moved');return {visible:false}}
  flight.bounds??=bounds;flight.theme??=value.theme??'light'
  void reveal(flight)
  return {visible:flight.shown}
 }
 function removeView(){
  const owned=view;view=null
  if(!owned)return
  owned.setVisible(false)
  if(!parent.isDestroyed())parent.contentView.removeChildView(owned)
  if(!owned.webContents.isDestroyed())owned.webContents.close()
 }
 function dispose(reason){
  const flight=pending
  generation++;context=null;approved=false;selected=null;choosing=null
  flight?.finish(null);removeView()
  if(flight&&typeof reason==='string')try{onDismiss({requestId:flight.metadata.requestId,reason})}catch{}
 }
 function resize(){if(pending&&(pending.bounds||pending.shown||pending.revealing))dispose('consent_layout_moved')}
 const navigation=(event,_url,_inPlace,isMainFrame)=>{if(event.isMainFrame??isMainFrame)dispose()}
 const lost=()=>dispose()
 const scrollInput=(_event,input)=>{if(['mouseWheel','gestureScrollBegin','gestureScrollUpdate','gestureFlingStart','touchScrollStarted'].includes(input?.type)&&pending&&(pending.bounds||pending.shown||pending.revealing))dispose('consent_layout_moved')}
 const parentClosed=()=>{closed=true;dispose();parent.removeListener('resize',resize);parent.removeListener('close',lost);parent.webContents.removeListener('did-start-navigation',navigation);parent.webContents.removeListener('render-process-gone',lost);parent.webContents.removeListener('input-event',scrollInput)}
 parent.on('resize',resize);parent.on('close',lost);parent.once('closed',parentClosed)
 parent.webContents.on('did-start-navigation',navigation);parent.webContents.on('render-process-gone',lost);parent.webContents.on('input-event',scrollInput)
 function begin(input){if(context)throw Error('computer_busy');if(closed||parent.isDestroyed())throw Error('native_permission_unavailable');context={input:structuredClone(input),generation:++generation};approved=false;selected=null}
 function ensureView(token){
  if(view)return view
  const owned=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInSubFrames:false,nodeIntegrationInWorker:false,webSecurity:true,webviewTag:false,partition:'tarx-native-consent-'+randomBytes(16).toString('hex')}})
  view=owned;owned.setVisible(false);owned.setBackgroundColor('#00000000')
  const wc=owned.webContents
  wc.setWindowOpenHandler(()=>({action:'deny'}))
  wc.session.setPermissionRequestHandler((_wc,_kind,reply)=>reply(false))
  wc.session.setPermissionCheckHandler(()=>false)
  wc.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','file://*/*','ftp://*/*','ws://*/*','wss://*/*']},(_details,reply)=>reply({cancel:true}))
  wc.session.on('will-download',event=>event.preventDefault())
  wc.on('will-attach-webview',event=>event.preventDefault())
  wc.on('will-redirect',event=>event.preventDefault())
  wc.on('will-frame-navigate',event=>{if(!event.isMainFrame)event.preventDefault()})
  wc.on('will-navigate',event=>{
   event.preventDefault()
   const flight=pending
   if(view!==owned||flight?.view!==owned||!current(token)||flight.context!==token||flight.signal?.aborted||event.isMainFrame!==true||event.frame!==wc.mainFrame||event.initiator&&event.initiator!==wc.mainFrame)return
   try{const address=new URL(event.url)
    if(address.protocol!=='tarx-consent:'||address.hostname!==flight.nonce||address.username||address.password||address.hash)return
    if(address.pathname==='/cancel'&&!address.search){dispose('consent_cancelled');return}
    if(address.pathname!=='/allow'||!flight.shown||!flight.bounds||flight.revealedAt===null||now()-flight.revealedAt<500)return
    if(parent.isVisible()!==true||parent.isMinimized()===true)return
    if(!safeBounds(flight.bounds,flight.metadata.height)){dispose('consent_layout_invalid');return}
    if(flight.choices){
     if([...address.searchParams.keys()].join(',')!=='window')return
     const index=address.searchParams.get('window');if(!/^(0|[1-9][0-9]?)$/.test(index??''))return
     const row=flight.choices[Number(index)];if(row)flight.finish(structuredClone(row))
    }else if(!address.search)flight.finish(true)
   }catch{}
  })
  wc.on('before-input-event',(event,input)=>{if(input.type==='keyDown'&&input.key==='Escape'&&pending?.view===owned){event.preventDefault();dispose('consent_cancelled')}})
  wc.on('render-process-gone',()=>{if(view===owned)dispose()})
  wc.once('destroyed',()=>{if(view===owned)dispose()})
  parent.contentView.addChildView(owned)
  if(!current(token)){removeView();throw Error('native_permission_unavailable')}
  return owned
 }
 async function ask(token,{body,choices=null,button='Allow',signal}){
  if(!current(token)||signal?.aborted)return null
  if(pending)throw Error('computer_busy')
  const owned=ensureView(token),wc=owned.webContents
  return new Promise((resolve,reject)=>{
   const nonce=randomBytes(24).toString('hex')
   const finish=(value,error=false)=>{
    if(pending?.nonce!==nonce)return
    signal?.removeEventListener('abort',abort);pending=null
    // Remove native controls from AX before publishing or resolving planning consent.
    if(view===owned)removeView()
    publish()
    if(!parent.isDestroyed()&&!parent.webContents.isDestroyed())parent.webContents.focus()
    if(error)reject(Error('native_permission_unavailable'));else resolve(value)
   }
   const abort=()=>dispose()
   pending={nonce,context:token,view:owned,signal,choices:choices?structuredClone(choices):null,finish,loaded:false,bounds:null,shown:false,revealedAt:null,revealing:false,theme:null,metadata:{requestId:token.input.requestId,channelId:token.input.channelId,agentId:token.input.agentId,stageId:randomBytes(16).toString('hex'),height:choices?420:340,phase:choices?'review':'allow'}}
   publish()
   signal?.addEventListener('abort',abort,{once:true})
   if(signal?.aborted){dispose();return}
   const select=choices?`<label for="window">Window</label><select id="window" name="window" required><option value="">Choose a window</option>${choices.map((row,index)=>`<option value="${index}">${escape(row.title||row.app)}</option>`).join('')}</select>`:''
   const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action tarx-consent:; base-uri 'none'"><meta name="viewport" content="width=device-width"><title>TARX computer task</title><style>:root{--canvas:#f7f7f7;--bubble:oklch(.91 0 0);--ink:oklch(.22 0 0);--field:#f7f7f7;--line:#888}html{background:var(--canvas);color:var(--ink);font:700 15px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;letter-spacing:-.011em}body{margin:0;height:100vh;background:transparent}form{height:100%;box-sizing:border-box;padding:10px 16px;background:var(--bubble);border-radius:18px;overflow:hidden;display:flex;flex-direction:column;min-height:0}.details{overflow:auto;min-height:0;flex:1}p{margin:0 0 8px;overflow-wrap:anywhere}label{display:block;margin:8px 0 4px}select{width:100%;box-sizing:border-box;min-height:44px;font:inherit;padding:8px;background:var(--field);color:var(--ink);border:1px solid var(--line);border-radius:8px}.actions{display:flex;align-items:center;gap:12px;padding-top:10px;flex-shrink:0}button,.cancel{box-sizing:border-box;min-height:44px;font:inherit;padding:8px 16px;border-radius:8px;border:1px solid var(--line);text-decoration:none;color:var(--ink);background:var(--field)}button{background:#38adfa;border-color:#38adfa;color:#071b29;font-weight:600}:focus-visible{outline:2px solid var(--ink);outline-offset:2px}.scope{white-space:pre-wrap}</style><body><form aria-label="TARX computer task" action="tarx-consent://${nonce}/allow" method="get"><div class="details">${body}${select}</div><div class="actions"><a class="cancel" autofocus href="tarx-consent://${nonce}/cancel">Cancel</a><button type="submit">${escape(button)}</button></div></form></body></html>`
   const flight=pending
   Promise.resolve(wc.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html))).then(()=>{if(pending===flight&&view===owned&&current(token)&&!signal?.aborted){flight.loaded=true;void reveal(flight)}}).catch(()=>{if(pending===flight)finish(null,true)})
  })
 }
 return {begin,end:dispose,dispose,layout,get permission(){return metadata()},get active(){return context!==null},
  async approve(request){
   const token=context
   if(!current(token)||request.signal?.aborted)return false
   if(request.kind==='session')return approved&&request.goal===token.input.goal
   if(request.kind!=='pairing'||approved||choosing)return false
   const flight={context:token};choosing=flight
   try{
    const choices=await listWindows()
    if(!current(token)||choosing!==flight||request.signal?.aborted)return false
    if(!choices.length)throw Error('native_window_required')
    const choice=await ask(token,{body:`<p>${escape(token.input.goal)}</p><p>I’ll use TARX Supercomputer to plan with your goal and this window’s control labels. Labels may include page content. Window details, field values and chat history stay on this Mac.</p><p>You’ll review the plan before anything runs. Your account limits apply.</p>`,choices,button:'Review plan',signal:request.signal})
    if(!choice||!current(token)||request.signal?.aborted)return false
    selected=choice;approved=true;return true
   }finally{if(choosing===flight)choosing=null}
  },
  async selectWindow(inventory,_request,{signal}={}){
   const token=context
   if(!current(token)||!approved||!selected||signal?.aborted)return null
   const rows=inventory.filter(row=>['app','id','pid','title'].every(key=>row[key]===selected[key]));return rows.length===1?structuredClone(rows[0]):null
  },
  async confirmPlan(plan,{signal}={}){
   const token=context,window=selected?structuredClone(selected):null,snapshot=structuredClone(plan)
   if(!current(token)||!approved||!window||signal?.aborted||snapshot.goal!==token.input.goal||['app','id','pid','title'].some(key=>snapshot.window[key]!==window[key]))return false
   const answer=await ask(token,{body:`<p>${escape(snapshot.goal)}</p><p><strong>Window:</strong> ${escape(window.title||window.app)}</p><p class="scope">${escape([...snapshot.actions.map(action=>'Click '+action.name),...snapshot.success.map(item=>'Verify '+item.name+(item.kind==='count'?' (count '+item.count+')':' is enabled'))].join('\n'))}</p><p>TARX Supercomputer plans. Actions stay on this Mac. Stop any time.</p>`,signal})
   return answer===true&&current(token)&&approved&&!signal?.aborted&&JSON.stringify(plan)===JSON.stringify(snapshot)&&['app','id','pid','title'].every(key=>selected?.[key]===window[key])
  }}
}
module.exports={createNativeTaskConsent}
