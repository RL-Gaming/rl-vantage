// The deck page's window into the desktop app: version, settings, updates and focus. Nothing else is exposed.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vantageApp', {
  info: () => ipcRenderer.invoke('vantage:info'),
  set: (key, value) => ipcRenderer.invoke('vantage:set', key, value),
  setToken: (token) => ipcRenderer.invoke('vantage:setToken', token),
  pickFolder: (title, start) => ipcRenderer.invoke('vantage:pickFolder', title, start),
  displays: () => ipcRenderer.invoke('vantage:displays'),
  moveTo: (id) => ipcRenderer.invoke('vantage:moveTo', id),
  reportPreview: (what, steps) => ipcRenderer.invoke('vantage:reportPreview', what, steps),
  reportSend: (title, what, steps) => ipcRenderer.invoke('vantage:reportSend', title, what, steps),
  reportBrowser: (title, what, steps) => ipcRenderer.invoke('vantage:reportBrowser', title, what, steps),
  reportSave: (title, what, steps) => ipcRenderer.invoke('vantage:reportSave', title, what, steps),
  quit: () => ipcRenderer.invoke('vantage:quit'),
  minimize: () => ipcRenderer.invoke('vantage:minimize'),
  setZoom: (factor) => ipcRenderer.invoke('vantage:zoom', factor),
  checkForUpdates: () => ipcRenderer.invoke('vantage:check'),
  installUpdate: () => ipcRenderer.invoke('vantage:install'),
  problem: (action) => ipcRenderer.invoke('vantage:problem', action),
  wantFocus: (want) => ipcRenderer.send('vantage:wantFocus', Boolean(want)),
  onUpdate: (cb) => ipcRenderer.on('vantage:update', (_e, u) => cb(u))
});
