const { webFrame, contextBridge, ipcRenderer, webUtils } = require('electron');

/* XSD Easy Viewer: every window is a visor (index.html?ventana=xvfs&visor=N). It only gets what a visor needs:
   its own XSD / WSDL (read by main.js), opening more files (dialog or dropped files) and saving the summary as PDF. */
contextBridge.exposeInMainWorld('xsdEasyVisor', {
  appName: 'XSD Easy Viewer',
  get: () => ipcRenderer.invoke('visor:get'),
  ready: () => ipcRenderer.send('visor:ready'),
  pick: () => ipcRenderer.invoke('visor:pick'),
  /* Files dropped on the window: their path on the disk, then main.js opens them */
  pathOf: (file) => { try { return (webUtils && webUtils.getPathForFile(file)) || null; } catch (e) { return null; } },
  open: (paths) => ipcRenderer.invoke('visor:open', paths)
});
/* The language of the page, for the native dialogs (main.js) */
/* Scale of the whole app (Ajustes > Escala): the zoom of the window, like the scale of Windows, for this app only */
contextBridge.exposeInMainWorld('xsdEasyZoom', {
  set: (f) => { const v = Number(f); webFrame.setZoomFactor(v >= 0.5 && v <= 2 ? v : 1); },
  get: () => webFrame.getZoomFactor()
});

contextBridge.exposeInMainWorld('xsdEasyLang', { set: (id) => ipcRenderer.send('app:lang', String(id || 'es')) });
contextBridge.exposeInMainWorld('xsdEasyPdf', {
  save: (html, name) => ipcRenderer.invoke('pdf:save', html, name)
});
