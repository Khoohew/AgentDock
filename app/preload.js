const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('load'),
  save: (d) => ipcRenderer.invoke('save', d),
  prepare: (p, proxy) => ipcRenderer.invoke('prepare', p, proxy),
  quota: (p, kind, proxy) => ipcRenderer.invoke('quota', p, kind, proxy),
  wipe: (p) => ipcRenderer.invoke('wipe', p),
  openExternal: (u) => ipcRenderer.invoke('open-external', u),
});
