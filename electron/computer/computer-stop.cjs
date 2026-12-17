'use strict'

/** Native escape remains available if the renderer is hidden or stops responding. */
function installComputerStop({ Menu, session, onSettings, onCheckForUpdates, onHelp }) {
  if (!Menu) return
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'TARX', submenu: [
      { role: 'about' },
      { label: 'Check for Updates…', enabled: Boolean(onCheckForUpdates), click: () => onCheckForUpdates?.() },
      { type: 'separator' },
      { label: 'Settings…', accelerator: 'CommandOrControl+,', enabled: Boolean(onSettings), click: () => onSettings?.() },
      { type: 'separator' },
      { label: 'Stop computer use', accelerator: 'CommandOrControl+Shift+Escape', click: () => session.stop() },
      { type: 'separator' }, { role: 'services' },
      { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
      { type: 'separator' }, { role: 'quit' },
    ] },
    { label: 'File', submenu: [{ role: 'close' }] },
    { role: 'editMenu' }, { role: 'windowMenu' },
    { role: 'help', submenu: [
      { label: 'TARX documentation', click: () => onHelp?.() },
      { label: 'Stop computer use', accelerator: 'CommandOrControl+Shift+Escape', click: () => session.stop() },
    ] },
  ]))
}
module.exports = { installComputerStop }
