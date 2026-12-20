const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('load'),
  save: (d) => ipcRenderer.invoke('save', d),
  prepare: (p, proxy) => ipcRenderer.invoke('prepare', p, proxy),
  quota: (p, kind, proxy) => ipcRenderer.invoke('quota', p, kind, proxy),
  quotaParse: (raw) => ipcRenderer.invoke('quota-parse', raw),
  wipe: (p) => ipcRenderer.invoke('wipe', p),
  openExternal: (u) => ipcRenderer.invoke('open-external', u),
  avatar: (p, u) => ipcRenderer.invoke('avatar', p, u),
});
