'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (state) => ipcRenderer.invoke('state:save', state),

  saveImage: (data, mime) => ipcRenderer.invoke('image:save', { data, mime }),
  pickImages: () => ipcRenderer.invoke('image:pick'),
  readClipboardImage: () => ipcRenderer.invoke('clipboard:read-image'),
  imageDataUrl: (fileName) => ipcRenderer.invoke('image:data-url', fileName),

  importText: () => ipcRenderer.invoke('text:import'),
  exportHtml: (payload) => ipcRenderer.invoke('export:html', payload),
  exportText: (payload) => ipcRenderer.invoke('export:text', payload),

  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
  getInfo: () => ipcRenderer.invoke('app:info'),
  print: () => ipcRenderer.invoke('app:print'),

  setTheme: (theme) => ipcRenderer.invoke('window:set-theme', theme),
  setPageZoom: (zoom) => ipcRenderer.invoke('window:set-zoom', zoom),
  setTitle: (title) => ipcRenderer.send('window:set-title', title),
  editAction: (action) => ipcRenderer.invoke('edit:action', action),

  closeReady: () => ipcRenderer.send('app:close-ready'),
  cancelClose: () => ipcRenderer.send('app:cancel-close'),
  onRequestClose: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:request-close', listener);
    return () => ipcRenderer.removeListener('app:request-close', listener);
  },
});
