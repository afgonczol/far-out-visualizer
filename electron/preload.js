// The only things the page may ask of the desktop app.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desk', {
  capture: () => ipcRenderer.send('capture'),
  onTop: (on) => ipcRenderer.send('on-top', !!on),
});
