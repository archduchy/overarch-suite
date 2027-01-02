const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bridge', { sandboxed: process.sandboxed === true, ask: (what) => ipcRenderer.invoke('ask', what) });
