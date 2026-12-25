'use strict'
const { contextBridge, ipcRenderer } = require('electron')
// A finite, top-level-only API. No ipcRenderer, filesystem, process or shell escape.
if (process.isMainFrame) contextBridge.exposeInMainWorld('tarxDesktop',Object.freeze({
 status:()=>ipcRenderer.invoke('tarx:computer','desktopStatus'),
 computer:Object.freeze({
  prepare:input=>ipcRenderer.invoke('tarx:computer','prepare',input),
  status:()=>ipcRenderer.invoke('tarx:computer','status'),
  connect:input=>ipcRenderer.invoke('tarx:computer','connect',input),
  request:input=>ipcRenderer.invoke('tarx:computer','request',input),
  receipt:input=>ipcRenderer.invoke('tarx:computer','receipt',input),
  permissionLayout:input=>ipcRenderer.invoke('tarx:computer','permissionLayout',input),
  onPermission:listener=>{
   if(typeof listener!=='function')throw Error('invalid_permission_listener')
   let active=true,revision=0
   const receive=(_event,state)=>{if(active){revision++;listener(state)}}
   ipcRenderer.on('tarx:computer-permission',receive)
   void ipcRenderer.invoke('tarx:computer','permissionStatus').then(reply=>{if(active&&revision===0&&reply?.ok===true)listener(reply.value)}).catch(()=>{})
   return ()=>{active=false;ipcRenderer.removeListener('tarx:computer-permission',receive)}
  },
  start:input=>ipcRenderer.invoke('tarx:computer','start',input),
  apps:id=>ipcRenderer.invoke('tarx:computer','apps',{id}),
  windows:(id,app)=>ipcRenderer.invoke('tarx:computer','windows',{id,app}),
  launch:(id,app)=>ipcRenderer.invoke('tarx:computer','launch',{id,app}),
  observe:(id,app)=>ipcRenderer.invoke('tarx:computer','observe',{id,app}),
  act:(id,action)=>ipcRenderer.invoke('tarx:computer','act',{id,action}),
  stop:input=>ipcRenderer.invoke('tarx:computer','stop',input),
  onState:listener=>{
   const receive=(_event,state)=>listener(state)
   ipcRenderer.on('tarx:computer-state',receive)
   return ()=>ipcRenderer.removeListener('tarx:computer-state',receive)
  },
  computerUse:Object.freeze({
   status:input=>ipcRenderer.invoke('computer-use:status',input),
   observe:input=>ipcRenderer.invoke('computer-use:observe',input),
   runStep:input=>ipcRenderer.invoke('computer-use:run-step',input),
   cancel:input=>ipcRenderer.invoke('computer-use:cancel',input),
  }),
 })
}))
