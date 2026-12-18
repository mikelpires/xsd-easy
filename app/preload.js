const { webFrame, contextBridge, ipcRenderer, webUtils } = require('electron');

/* Bridge used by index.html for workspaces on disk. The page only reaches files inside the open workspace
   (main.js checks every path), plus the files and folders the user picks in a save dialog. */
/* Messages between the windows of the app ("Abrir en nueva ventana"): main.js relays them. Only the state shown on
   screen travels (XSD, design, mapping...), never file access. */
contextBridge.exposeInMainWorld('xsdEasyPeer', {
  send: (msg, toId, exceptId) => ipcRenderer.send('peer:send', msg, toId == null ? null : toId, exceptId == null ? null : exceptId),
  on: (cb) => { ipcRenderer.on('peer:msg', (e, msg, fromId) => cb(msg, fromId)); }
});

/* The language of the page, for the native dialogs (main.js) */
/* Scale of the whole app (Ajustes > Escala): the zoom of the window, like the scale of Windows, for this app only */
contextBridge.exposeInMainWorld('xsdEasyZoom', {
  set: (f) => { const v = Number(f); webFrame.setZoomFactor(v >= 0.5 && v <= 2 ? v : 1); },
  get: () => webFrame.getZoomFactor()
});

contextBridge.exposeInMainWorld('xsdEasyLang', { set: (id) => ipcRenderer.send('app:lang', String(id || 'es')) });

/* "Exportar PDF" of the summary, in every window: main.js prints the given page to a PDF file chosen by the user */
contextBridge.exposeInMainWorld('xsdEasyPdf', {
  save: (html, name) => ipcRenderer.invoke('pdf:save', html, name)
});

/* A window opened with "Abrir en nueva ventana" (index.html?ventana=...) gets no bridge: it shows one viewer and
   its changes travel to the main window, the only one that reads and writes the workspace. */
const isViewWindow = /[?&]ventana=/.test(window.location.search || '');
/* A visor opened from Windows with a .xsd ("Abrir con..."): it only reads its own XSD, and can hand it to the app */
if (/[?&]visor=/.test(window.location.search || '')) {
  contextBridge.exposeInMainWorld('xsdEasyVisor', {
    get: () => ipcRenderer.invoke('visor:get'),
  ready: () => ipcRenderer.send('visor:ready'),
    toApp: () => ipcRenderer.invoke('visor:toApp')
  });
}
if (!isViewWindow) contextBridge.exposeInMainWorld('xsdEasy', {
  platform: process.platform,
  version: process.versions.electron,
  info: () => ipcRenderer.invoke('ws:info'),
  create: (suggestion) => ipcRenderer.invoke('ws:create', suggestion),
  open: (dir) => ipcRenderer.invoke('ws:open', dir || null),
  close: () => ipcRenderer.invoke('ws:close'),
  snapshot: () => ipcRenderer.invoke('ws:snapshot'),
  write: (rel, data) => ipcRenderer.invoke('ws:write', rel, data),
  remove: (rel) => ipcRenderer.invoke('ws:remove', rel),
  readDir: (rel, exts) => ipcRenderer.invoke('ws:readDir', rel, exts || null),
  forget: (dir) => ipcRenderer.invoke('ws:forget', dir),
  empty: () => ipcRenderer.invoke('ws:empty'),
  reveal: (rel) => ipcRenderer.invoke('ws:reveal', rel || null),
  saveAs: (opts) => ipcRenderer.invoke('ws:saveAs', opts),
  saveFolder: (opts) => ipcRenderer.invoke('ws:saveFolder', opts),
  jaxbCandidates: () => ipcRenderer.invoke('jaxb:candidates'),
  jaxbCheck: (exe) => ipcRenderer.invoke('jaxb:check', exe),
  jaxbPickXjc: (current) => ipcRenderer.invoke('jaxb:pickXjc', current || null),
  jaxbPickOut: () => ipcRenderer.invoke('jaxb:pickOut'),
  jaxbRun: (o) => ipcRenderer.invoke('jaxb:run', o),
  jaxbReveal: (dir) => ipcRenderer.invoke('jaxb:reveal', dir),
  setDirty: (v) => ipcRenderer.send('ws:dirty', !!v),
  flushed: () => ipcRenderer.send('ws:flushed'),
  onChanged: (cb) => { ipcRenderer.on('ws:changed', (e, ev) => cb(ev)); },
  onFlush: (cb) => { ipcRenderer.on('ws:flush', () => cb()); },
  onVisorLoad: (cb) => { ipcRenderer.on('visor:load', (e, d) => cb(d)); },
  /* "Visor XSD" of the start menu: pick .xsd files and open each one in a visor window */
  pickVisor: () => ipcRenderer.invoke('visor:pick'),
  /* Where a dropped or picked file is on the disk, and the XSD it includes or imports (read by main.js) */
  pathOf: (file) => { try { return (webUtils && webUtils.getPathForFile(file)) || null; } catch (e) { return null; } },
  xsdDeps: (paths, have) => ipcRenderer.invoke('xsd:deps', paths, have),
  /* "Peticion de cambios" keeps nothing on disk: this only erases what older versions left (main.js) */
  tplForget: () => ipcRenderer.invoke('tpl:forget')
});
