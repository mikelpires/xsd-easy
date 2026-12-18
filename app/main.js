const { app, BrowserWindow, Menu, ipcMain, dialog, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { Workspace, Recent, writeFolder } = require('./workspace');
const Jaxb = require('./jaxb');

let mainWindow = null;
let ws = null;            /* open workspace */
let dirty = false;        /* the page has changes not yet written */
let closing = false;
let recent = null;
/* Folders outside the workspace that the user picked for JAXB output (the page can only use these) */
const jaxbOut = new Set();
/* Windows opened with "Abrir en nueva ventana": the same page showing one viewer, kept in step with the main window */
const views = new Set();
const { pathToFileURL } = require('url');
let jaxbLast = null;
/* Viewer windows opened from Windows ("Abrir con..." on a .xsd): no workspace, no main window needed */
const visors = new Map();   /* window id -> { name, main, files: [{ name, bytes }], notFound: [...] } */
let visorSeq = 0;
let pendingLoad = null;     /* XSD to load in a main window that is still being created */

/* index.html and its address, to tell our own page from anything else */
const pagePath = path.join(__dirname, 'index.html');
const pageUrl = pathToFileURL(pagePath).href;
function normUrl(u) { let b = String(u || '').split(/[?#]/)[0]; try { b = decodeURI(b); } catch (e) { /* keep it */ } return process.platform === 'win32' ? b.toLowerCase() : b; }
function samePage(u) { return normUrl(u) === normUrl(pageUrl); }

/* "Acerca de..." (Ajustes): a small window the page fills itself (about:blank, written by the opener). It gets no
   preload and no bridge; its links (Ko-fi) open in the browser. */
function aboutWindow() {
  return {
    action: 'allow',
    overrideBrowserWindowOptions: {
      width: 860, height: 780, minWidth: 420, minHeight: 360, show: true, backgroundColor: '#edf1f5', autoHideMenuBar: true,
      title: 'XSD Easy', icon: path.join(__dirname, 'build', 'icon.ico'),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    }
  };
}
/* Every window (also the ones made by window.open): links to the web open in the browser, never inside the app */
app.on('web-contents-created', (e, wc) => {
  wc.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  wc.on('will-navigate', (ev, url) => { if (/^https?:/i.test(url)) { ev.preventDefault(); shell.openExternal(url); } });
});

function defaultDir() { return path.join(app.getPath('documents'), 'XSD Easy'); }
/* Folders that can never be a workspace (nor contain one being emptied) */
function protectedDirs() {
  const out = [defaultDir()];
  ['home', 'documents', 'desktop', 'downloads', 'music', 'pictures', 'videos', 'appData', 'userData', 'temp', 'exe'].forEach((k) => {
    try { const d = app.getPath(k); out.push(k === 'exe' ? path.dirname(d) : d); } catch (e) { /* not available on this system */ }
  });
  ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'PUBLIC'].forEach((k) => { if (process.env[k]) out.push(process.env[k]); });
  return out;
}
function checkDir(dir, creating) {
  return Workspace.problem(dir, { protect: protectedDirs(), workspacesHome: defaultDir(), creating: !!creating });
}
function trash(full) { return shell.trashItem(full); }
function send(channel, payload) { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload); }

async function openWorkspace(dir, isNew) {
  if (!dir) return null;
  if (!isNew && !fs.existsSync(dir)) { recent.forget(dir); throw new Error('La carpeta ya no existe: ' + dir); }
  /* Only real workspaces are opened, and new ones only in a folder of their own */
  const why = checkDir(dir, isNew);
  if (why) { if (!isNew) recent.forget(dir); throw new Error(why); }
  if (ws) ws.unwatch();
  ws = await Workspace.init(dir);
  recent.touch(ws.root);
  ws.watch((ev) => send('ws:changed', ev));
  const snap = await ws.snapshot();
  snap.recent = validRecent();
  return snap;
}
/* Recent workspaces that are still valid ones */
function validRecent() {
  const list = recent.load(), ok = list.filter((r) => !checkDir(r.path, false));
  if (ok.length !== list.length) list.filter((r) => checkDir(r.path, false)).forEach((r) => recent.forget(r.path));
  return ok;
}
/* Language of the native dialogs: the one of the page (Spanish, or English for any other) */
let lang = 'es';
const EN = {
  'Nuevo workspace': 'New workspace', 'Crear workspace': 'Create workspace', 'Abrir workspace': 'Open workspace', 'Guardar': 'Save',
  'Todos los archivos': 'All files', 'Carpeta para los XML': 'Folder for the XML files', 'Guardar aqu\u00ed': 'Save here',
  'Elegir XJC (carpeta bin de una JDK)': 'Choose XJC (bin folder of a JDK)', 'Usar este XJC': 'Use this XJC',
  'Carpeta donde generar las clases Java': 'Folder where the Java classes are generated', 'Generar aqu\u00ed': 'Generate here',
  'Abrir un XSD o un WSDL en el Diagrama XSD': 'Open an XSD or a WSDL in the XSD Diagram', 'Esquemas XSD y WSDL': 'XSD schemas and WSDL',
  'No se ha podido leer ': 'Could not read ', 'Exportar PDF': 'Export PDF'
};
function T(s) { return lang !== 'es' && EN[s] ? EN[s] : s; }
function needWs() { if (!ws) throw new Error('No hay ning\u00fan workspace abierto.'); return ws; }

function registerIpc() {
  /* The page says which language it uses (on start and whenever it changes in its settings) */
  ipcMain.on('app:lang', (e, id) => { lang = String(id || 'es'); global.xsdEasyLang = lang; });
  ipcMain.handle('ws:info', () => ({ recent: validRecent(), defaultDir: defaultDir(), current: ws ? ws.root : null }));

  ipcMain.handle('ws:create', async (e, suggestion) => {
    fs.mkdirSync(defaultDir(), { recursive: true });
    const r = await dialog.showSaveDialog(mainWindow, {
      title: T('Nuevo workspace'), buttonLabel: T('Crear workspace'),
      defaultPath: path.join(defaultDir(), suggestion || T('Nuevo workspace')),
      properties: ['createDirectory', 'showOverwriteConfirmation']
    });
    if (r.canceled || !r.filePath) return null;
    /* An existing workspace with that name is simply opened */
    if (Workspace.isWorkspace(r.filePath)) return openWorkspace(r.filePath, false);
    return openWorkspace(r.filePath, true);
  });

  ipcMain.handle('ws:open', async (e, dir) => {
    if (!dir) {
      fs.mkdirSync(defaultDir(), { recursive: true });
      const r = await dialog.showOpenDialog(mainWindow, {
        title: T('Abrir workspace'), buttonLabel: T('Abrir workspace'), defaultPath: defaultDir(),
        properties: ['openDirectory', 'createDirectory']
      });
      if (r.canceled || !r.filePaths.length) return null;
      dir = r.filePaths[0];
    }
    return openWorkspace(dir, false);
  });

  ipcMain.handle('ws:close', () => { if (ws) ws.unwatch(); ws = null; return true; });
  ipcMain.handle('ws:snapshot', () => needWs().snapshot());
  ipcMain.handle('ws:write', (e, rel, data) => needWs().write(rel, data));
  ipcMain.handle('ws:remove', (e, rel) => needWs().remove(rel, trash));
  ipcMain.handle('ws:readDir', (e, rel, exts) => needWs().readDir(rel, exts));
  ipcMain.handle('ws:forget', (e, dir) => recent.forget(dir));
  /* "Empezar de cero": the workspace is emptied (its files go to the recycle bin), the watcher is paused meanwhile */
  ipcMain.handle('ws:empty', async () => {
    const w = needWs();
    const why = checkDir(w.root, false);
    if (why) throw new Error('No se vac\u00eda: ' + why);
    w.unwatch();
    try { await w.empty(trash); } finally { w.watch((ev) => send('ws:changed', ev)); }
    return true;
  });
  ipcMain.handle('ws:reveal', async (e, rel) => {
    const target = ws ? (rel ? ws.abs(rel) : ws.root) : defaultDir();
    fs.mkdirSync(target, { recursive: true });
    const err = await shell.openPath(target);
    return !err;
  });

  /* Save one file where the user chooses (the dialog starts in the workspace folder given by defaultRel) */
  ipcMain.handle('ws:saveAs', async (e, opts) => {
    opts = opts || {};
    let start = defaultDir();
    /* Exports start outside the workspace (Documents\\XSD Easy); other saves start in its folder */
    if (ws && !opts.outside) { start = opts.defaultRel ? ws.abs(opts.defaultRel) : ws.root; }
    fs.mkdirSync(start, { recursive: true });
    const r = await dialog.showSaveDialog(mainWindow, {
      title: opts.title || T('Guardar'), defaultPath: path.join(start, opts.name || 'archivo'),
      filters: opts.filters || [{ name: T('Todos los archivos'), extensions: ['*'] }]
    });
    if (r.canceled || !r.filePath) return null;
    await writeFolder(path.dirname(r.filePath), [{ name: path.basename(r.filePath), data: opts.data }]);
    return { path: r.filePath };
  });

  /* Save several files (generated XML) into a folder the user names; the dialog proposes xml/<name> */
  ipcMain.handle('ws:saveFolder', async (e, opts) => {
    opts = opts || {};
    let start = path.join(defaultDir(), 'xml');
    if (ws) start = ws.abs(opts.defaultRel || 'xml');
    fs.mkdirSync(start, { recursive: true });
    const r = await dialog.showSaveDialog(mainWindow, {
      title: opts.title || T('Carpeta para los XML'), buttonLabel: T('Guardar aqu\u00ed'),
      defaultPath: path.join(start, opts.suggest || 'xml'),
      properties: ['createDirectory']
    });
    if (r.canceled || !r.filePath) return null;
    const n = await writeFolder(r.filePath, opts.files || []);
    return { path: r.filePath, count: n };
  });

  /* ---------- JAXB generator (xjc) ---------- */
  ipcMain.handle('jaxb:candidates', () => Jaxb.candidates());
  ipcMain.handle('jaxb:check', (e, exe) => Jaxb.version(exe));
  ipcMain.handle('jaxb:pickXjc', async (e, current) => {
    let start = current && fs.existsSync(path.dirname(current)) ? path.dirname(current) : null;
    if (!start) { const c = Jaxb.candidates()[0]; start = c ? path.dirname(c) : (process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Java') : app.getPath('home')); }
    const win = process.platform === 'win32';
    const r = await dialog.showOpenDialog(mainWindow, {
      title: T('Elegir XJC (carpeta bin de una JDK)'), buttonLabel: T('Usar este XJC'), defaultPath: start,
      filters: win ? [{ name: 'XJC', extensions: ['exe', 'bat', 'cmd'] }, { name: T('Todos los archivos'), extensions: ['*'] }] : [],
      properties: ['openFile']
    });
    if (r.canceled || !r.filePaths.length) return null;
    return r.filePaths[0];
  });
  /* Another folder for the classes (for example src/main/java of a project) */
  ipcMain.handle('jaxb:pickOut', async () => {
    const start = jaxbLast && fs.existsSync(jaxbLast) ? jaxbLast : app.getPath('documents');
    const r = await dialog.showOpenDialog(mainWindow, {
      title: T('Carpeta donde generar las clases Java'), buttonLabel: T('Generar aqu\u00ed'), defaultPath: start,
      properties: ['openDirectory', 'createDirectory']
    });
    if (r.canceled || !r.filePaths.length) return null;
    const dir = path.resolve(r.filePaths[0]);
    if (path.parse(dir).root === dir) throw new Error('Elige una carpeta, no la ra\u00edz de una unidad.');
    if (ws && (dir === ws.root || dir.startsWith(ws.root + path.sep)) && !dir.startsWith(path.join(ws.root, 'jaxb') + path.sep)) {
      throw new Error('Dentro del workspace las clases van en su carpeta jaxb/: usa \u00abGenerar en jaxb/\u00bb o elige una carpeta fuera del workspace.');
    }
    jaxbOut.add(dir); jaxbLast = dir;
    return { path: dir, empty: await Jaxb.isEmptyDir(dir) };
  });
  /* o: { exe, files, bindings, extra, target: { ws: name } | { dir: picked folder } } */
  ipcMain.handle('jaxb:run', async (e, o) => {
    o = o || {};
    const t = o.target || {};
    let out, record = false, rel = null;
    if (t.ws) {
      const w = needWs(), parent = w.abs('jaxb');
      fs.mkdirSync(parent, { recursive: true });
      out = Jaxb.uniqueDir(parent, t.ws);
      rel = 'jaxb/' + path.basename(out);
      record = true;
    } else if (t.dir && jaxbOut.has(path.resolve(t.dir))) {
      out = path.resolve(t.dir);
    } else throw new Error('Carpeta de salida no v\u00e1lida.');
    const r = await Jaxb.generate({ exe: o.exe, files: o.files, bindings: o.bindings, extra: o.extra, out, record });
    r.rel = r.removed ? null : rel;
    if (!r.removed) jaxbOut.add(out);
    return r;
  });
  ipcMain.handle('jaxb:reveal', async (e, dir) => {
    const p = dir ? path.resolve(dir) : null;
    const okWs = ws && p && (p === ws.root || p.startsWith(ws.root + path.sep));
    if (!p || !(okWs || jaxbOut.has(p))) return false;
    return !(await shell.openPath(p));
  });

  /* Messages between the main window and the viewer windows: a viewer talks only to the main window; the main
     window talks to one viewer (toId) or to all of them (except one, exceptId). Windows opened from Windows with a
     .xsd (visors) are on their own: they take no part. */
  ipcMain.on('peer:send', (e, msg, toId, exceptId) => {
    const fromMain = !!mainWindow && !mainWindow.isDestroyed() && e.sender === mainWindow.webContents;
    const fromView = Array.from(views).some((w) => !w.isDestroyed() && w.webContents === e.sender);
    let targets;
    if (fromMain) targets = Array.from(views).filter((w) => !w.isDestroyed() && (toId == null || w.webContents.id === toId) && w.webContents.id !== exceptId);
    else targets = fromView && mainWindow && !mainWindow.isDestroyed() ? [mainWindow] : [];
    targets.forEach((w) => { try { w.webContents.send('peer:msg', msg, e.sender.id); } catch (err) { /* window gone */ } });
  });
  /* XSD files the user loaded (dropped or picked): the ones they include or import, read from the disk next to them.
     Only .xsd / .xml files are read; names the page already has are left out. */
  /* "Peticion de cambios" keeps facets and templates only in memory. Older versions kept them in a folder
     (Documentos\\XSD Easy\\Plantillas, or the one chosen in plantillas.json): the default folder goes to the recycle bin
     and the setting is removed, so no trace is left. A folder the user chose is not touched. */
  ipcMain.handle('tpl:forget', async () => {
    const conf = path.join(app.getPath('userData'), 'plantillas.json');
    try { fs.unlinkSync(conf); } catch (e) { /* not there */ }
    const d = path.join(defaultDir(), 'Plantillas');
    try { if (fs.existsSync(d)) await shell.trashItem(d); } catch (e) { /* in use or not allowed: left as is */ }
    return true;
  });

  ipcMain.handle('xsd:deps', (e, paths, have) => {
    const known = new Set((Array.isArray(have) ? have : []).map((n) => String(n).toLowerCase()));
    const files = [], notFound = [], added = new Set();
    (Array.isArray(paths) ? paths : []).slice(0, 200).forEach((p) => {
      if (typeof p !== 'string' || !path.isAbsolute(p) || !/\.(xsd|xml|wsdl)$/i.test(p)) return;
      try { if (!fs.statSync(p).isFile()) return; } catch (err) { return; }
      const t = readXsdTree(p);
      t.files.forEach((f) => {
        const low = f.name.toLowerCase();
        if (known.has(low) || added.has(low)) return;
        added.add(low);
        files.push({ name: f.name, bytes: f.bytes });
      });
      t.notFound.forEach((n) => notFound.push(n));
    });
    return { files, notFound: notFound.filter((n) => !n.clash && !(n.path && known.has(path.basename(n.path).toLowerCase()))) };
  });

  /* "Diagrama XSD" in the start menu: the user picks one or more .xsd, each opens in a visor (as with "Abrir con...") */
  ipcMain.handle('visor:pick', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: T('Abrir un XSD o un WSDL en el Diagrama XSD'),
      filters: [{ name: T('Esquemas XSD y WSDL'), extensions: ['xsd', 'wsdl'] }, { name: T('Todos los archivos'), extensions: ['*'] }],
      properties: ['openFile', 'multiSelections']
    });
    if (r.canceled || !r.filePaths.length) return 0;
    r.filePaths.forEach(openVisor);
    return r.filePaths.length;
  });
  /* A visor asks for its XSD (and the ones it depends on, read from the disk) */
  /* The visor has its XSD on screen: the window can be shown */
  ipcMain.on('visor:ready', (e) => revealVisor(BrowserWindow.fromWebContents(e.sender)));
  ipcMain.handle('visor:get', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    return win && visors.has(win.id) ? visors.get(win.id) : null;
  });
  /* "Exportar PDF" of the summary: Chromium prints the page (scripts off) in a hidden window, saved where the user says */
  ipcMain.handle('pdf:save', async (e, html, name) => {
    if (typeof html !== 'string' || html.length > 64 * 1024 * 1024) return { error: 'contenido no valido' };
    const parent = BrowserWindow.fromWebContents(e.sender) || mainWindow;
    const safe = (String(name || 'resumen.pdf').replace(/[\\/:*?"<>|]+/g, '_').replace(/\.pdf$/i, '') || 'resumen') + '.pdf';
    let dir; try { dir = app.getPath('documents'); } catch (x) { dir = app.getPath('home'); }
    const r = await dialog.showSaveDialog(parent, { title: T('Exportar PDF'), defaultPath: path.join(dir, safe), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled || !r.filePath) return { canceled: true };
    const tmp = path.join(app.getPath('temp'), 'xsd-easy-resumen-' + process.pid + '-' + Date.now() + '.html');
    const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    win.webContents.on('will-navigate', (ev) => ev.preventDefault());
    try {
      fs.writeFileSync(tmp, html, 'utf8');
      await win.loadFile(tmp);
      const pdf = await win.webContents.printToPDF({
        printBackground: true, pageSize: 'A4', preferCSSPageSize: true, displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: '<div style="width:100%;font-size:8px;color:#888;text-align:center;font-family:sans-serif"><span class="pageNumber"></span> / <span class="totalPages"></span></div>'
      });
      fs.writeFileSync(r.filePath, pdf);
      return { saved: true, path: r.filePath };
    } catch (err) {
      return { error: String((err && err.message) || err) };
    } finally {
      if (!win.isDestroyed()) win.destroy();
      try { fs.unlinkSync(tmp); } catch (x) { /* already gone */ }
    }
  });
  /* "Abrir en XSD Easy": the XSD of a visor goes to the main window (opened if needed) */
  ipcMain.handle('visor:toApp', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender), d = win ? visors.get(win.id) : null;
    if (!d) return false;
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show(); mainWindow.focus();
      mainWindow.webContents.send('visor:load', d);
    } else {
      pendingLoad = d;
      createWindow();
    }
    return true;
  });

  ipcMain.on('ws:dirty', (e, v) => { dirty = !!v; });
  ipcMain.on('ws:flushed', () => { dirty = false; if (closing && mainWindow) mainWindow.destroy(); });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 640,
    minHeight: 480,
    resizable: true,
    show: false,
    backgroundColor: '#edf1f5',
    title: 'XSD Easy',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  Menu.setApplicationMenu(null);
  /* Started to receive the XSD of a visor: the page does not ask for a workspace first */
  mainWindow.loadFile(pagePath, pendingLoad ? { query: { cargar: '1' } } : undefined);
  mainWindow.webContents.once('did-finish-load', () => {
    if (pendingLoad && mainWindow) { mainWindow.webContents.send('visor:load', pendingLoad); pendingLoad = null; }
  });
  /* Always maximized: maximize() also shows it; show() only if it is still hidden */
  mainWindow.once('ready-to-show', () => afterSplash(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.maximize(); if (!mainWindow.isVisible()) mainWindow.show();
  }));

  /* Links to other sites open in the normal browser; the page itself can open its viewers in windows of their own */
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank') return aboutWindow();
    if (/^https?:/i.test(url)) { shell.openExternal(url); return { action: 'deny' }; }
    if (samePage(url) && /[?&]ventana=[A-Za-z0-9_-]+/.test(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1280, height: 820, minWidth: 480, minHeight: 320, show: true, backgroundColor: '#edf1f5', autoHideMenuBar: true,
          title: 'XSD Easy', icon: path.join(__dirname, 'build', 'icon.ico'),
          /* Same preload, but it gives no workspace bridge to these windows: only the main window touches the disk */
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') }
        }
      };
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('did-create-window', (win) => {
    views.add(win);
    win.setMenu(null);
    win.webContents.setWindowOpenHandler(({ url }) => { if (url === 'about:blank') return aboutWindow(); if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    /* Its own page loads (the first load can arrive as a navigation); anything else is blocked */
    win.webContents.on('will-navigate', (ev, url) => { if (!samePage(url)) ev.preventDefault(); });
    const wcId = win.webContents.id;
    win.on('closed', () => {
      views.delete(win);
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('peer:msg', { xe: 'closed' }, wcId);
    });
  });

  /* Pending changes are written before the window closes */
  mainWindow.on('close', (e) => {
    if (!dirty || closing) return;
    e.preventDefault();
    closing = true;
    send('ws:flush');
    setTimeout(() => { if (mainWindow) mainWindow.destroy(); }, 5000);
  });
  mainWindow.on('closed', () => { mainWindow = null; if (ws) ws.unwatch(); views.forEach((w) => { try { w.close(); } catch (e) { /* gone */ } }); });
}

/* More room for the page's JavaScript memory (large XML batches); the default limit can be lower */
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=4096');

/* ---------- Opening .xsd files from Windows ("Abrir con...") ----------
   Each file opens in a visor: the XSD diagram alone, with every XSD it includes or imports read from the disk
   (paths relative to the folder of the file that refers to them). A second launch goes to the running app. */
const MAX_DEPS = 500, MAX_BYTES = 200 * 1024 * 1024;
function xsdArgs(argv) {
  return (argv || []).slice(1).filter((a) => a && !/^--/.test(a) && /\.(xsd|xml|wsdl)$/i.test(a)).map((a) => path.resolve(a))
    .filter((a) => { try { return fs.statSync(a).isFile(); } catch (e) { return false; } });
}
/* schemaLocation of xs:include / xs:import / xs:redefine / xs:override (no XML parser here: a tolerant regular expression) */
function depLocations(text) {
  const out = [], re = /<(?:[A-Za-z_][\w.-]*:)?(include|import|redefine|override)\b[^>]*?\bschemaLocation\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  const clean = text.replace(/<!--[\s\S]*?-->/g, '');
  while ((m = re.exec(clean))) out.push((m[3] != null ? m[3] : m[4]).trim());
  /* WSDL 1.1: <wsdl:import location="..."> brings other WSDL (or XSD) documents */
  const rw = /<(?:[A-Za-z_][\w.-]*:)?import\b[^>]*?\blocation\s*=\s*("([^"]*)"|'([^']*)')/g;
  while ((m = rw.exec(clean))) out.push((m[2] != null ? m[2] : m[3]).trim());
  return out.filter(Boolean);
}
/* xs:import without schemaLocation: only the namespace says what is needed */
function nsOnlyImports(text) {
  const out = [], re = /<(?:[A-Za-z_][\w.-]*:)?import\b([^>]*)>/g;
  const clean = text.replace(/<!--[\s\S]*?-->/g, '');
  let m;
  while ((m = re.exec(clean))) {
    if (/\b(schemaLocation|location)\s*=/.test(m[1])) continue;
    const ns = /\bnamespace\s*=\s*("([^"]*)"|'([^']*)')/.exec(m[1]);
    if (ns) out.push(ns[2] != null ? ns[2] : ns[3]);
  }
  return out;
}
function targetNs(text) {
  const m = /<(?:[A-Za-z_][\w.-]*:)?schema\b[^>]*?\btargetNamespace\s*=\s*("([^"]*)"|'([^']*)')/.exec(text.slice(0, 20000));
  return m ? (m[2] != null ? m[2] : m[3]) : '';
}
/* Schema files under a folder (a few levels down), to find what a schemaLocation does not reach:
   an address on internet, a path that no longer matches, or an import with only a namespace */
function schemaIndex(root) {
  const byName = new Map(), list = [];
  let dirs = 0;
  const walk = (dir, depth) => {
    if (list.length > 3000 || depth > 4 || ++dirs > 1500) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/\.(xsd|wsdl)$/i.test(e.name)) {
        list.push(full);
        const low = e.name.toLowerCase();
        if (!byName.has(low)) byName.set(low, []);
        byName.get(low).push(full);
      }
    }
  };
  walk(root, 0);
  let nsMap = null;
  return {
    byName: (name, near) => {
      const all = byName.get(String(name).toLowerCase()) || [];
      if (!all.length) return null;
      /* The closest one to the file that asks for it */
      const score = (p) => { const a = path.relative(near, p).split(path.sep); return a.filter((x) => x === '..').length * 10 + a.length; };
      return all.slice().sort((x, y) => score(x) - score(y))[0];
    },
    byNs: (ns) => {
      if (!nsMap) {
        nsMap = new Map();
        list.slice(0, 1500).forEach((p) => {
          try {
            const fd = fs.openSync(p, 'r'), buf = Buffer.alloc(16384), n = fs.readSync(fd, buf, 0, buf.length, 0);
            fs.closeSync(fd);
            const t = targetNs(buf.slice(0, n).toString('utf8'));
            if (t && !nsMap.has(t)) nsMap.set(t, p);
          } catch (e) { /* unreadable: skipped */ }
        });
      }
      return nsMap.get(ns) || null;
    }
  };
}
function readXsdTree(file) {
  const files = [], notFound = [], seenPath = new Set(), byName = new Map(), haveNs = new Set();
  const rootDir = path.dirname(file);
  let total = 0;
  /* Where to look: the folder of the XSD and, if not there, the folder above it (a project with its schemas in
     sibling folders), but never a whole user folder or drive */
  const home = (() => { try { return app.getPath('home'); } catch (e) { return require('os').homedir(); } })();
  const up = path.dirname(rootDir), same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const roots = [rootDir].concat(up !== rootDir && !same(up, home) && path.dirname(up) !== up ? [up] : []);
  const indexes = [];
  const idx = () => ({
    byName: (name, near) => { for (let i = 0; i < roots.length; i++) { const x = (indexes[i] = indexes[i] || schemaIndex(roots[i])).byName(name, near); if (x) return x; } return null; },
    byNs: (ns) => { for (let i = 0; i < roots.length; i++) { const x = (indexes[i] = indexes[i] || schemaIndex(roots[i])).byNs(ns); if (x) return x; } return null; }
  });
  const exists = (p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
  const queue = [{ full: file, from: null, loc: null }];
  const pending = [];   /* imports with only a namespace: looked for at the end, when every other file is known */
  while ((queue.length || pending.length) && files.length < MAX_DEPS) {
    if (!queue.length) {
      const it = pending.shift();
      if (haveNs.has(it.ns)) continue;
      const hit = idx().byNs(it.ns);
      if (hit) queue.push({ full: hit, from: it.from, loc: 'namespace ' + it.ns });
      else notFound.push({ ns: it.ns, from: it.from, nsOnly: true });
      continue;
    }
    const it = queue.shift(), key = process.platform === 'win32' ? it.full.toLowerCase() : it.full;
    if (seenPath.has(key)) continue;
    seenPath.add(key);
    let bytes;
    try { bytes = fs.readFileSync(it.full); } catch (e) { notFound.push({ loc: it.loc, from: it.from, path: it.full }); continue; }
    total += bytes.length;
    if (total > MAX_BYTES) { notFound.push({ loc: it.loc, from: it.from, path: it.full, big: true }); break; }
    const name = path.basename(it.full), low = name.toLowerCase();
    /* The page knows files by their name: two different files with the same name cannot both be loaded */
    if (byName.has(low)) { notFound.push({ loc: it.loc, from: it.from, path: it.full, clash: byName.get(low) }); continue; }
    byName.set(low, it.full);
    files.push({ name, bytes, path: it.full });
    const text = bytes.toString('utf8');
    haveNs.add(targetNs(text));
    /* A WSDL may carry several schemas in <types>: their namespaces are there too */
    (text.match(/<(?:[A-Za-z_][\w.-]*:)?schema\b[^>]*?\btargetNamespace\s*=\s*("[^"]*"|'[^']*')/g) || []).forEach((t) => {
      const m2 = /targetNamespace\s*=\s*("([^"]*)"|'([^']*)')/.exec(t); if (m2) haveNs.add(m2[2] != null ? m2[2] : m2[3]);
    });
    const here = path.dirname(it.full);
    depLocations(text).forEach((loc) => {
      const remote = /^[a-z][a-z0-9+.-]*:\/\//i.test(loc) && !/^file:/i.test(loc);
      let p = loc.replace(/^file:\/\/\/?/i, '');
      try { p = decodeURIComponent(p); } catch (e) { /* keep it */ }
      p = p.split(/[?#]/)[0];
      const base = p.split(/[\\/]/).pop();
      /* Only schema files are read */
      if (!/\.(xsd|xml|wsdl)$/i.test(base || '')) { notFound.push({ loc, from: name, ext: true }); return; }
      let full = remote ? null : path.resolve(here, p);
      /* Not where it says (or on internet): a file with that name near the XSD */
      if (!full || !exists(full)) {
        const near = (byName.has(base.toLowerCase()) && byName.get(base.toLowerCase())) || (exists(path.join(here, base)) ? path.join(here, base) : idx().byName(base, here));
        if (near) full = near;
        else { notFound.push({ loc, from: name, remote, path: full }); return; }
      }
      queue.push({ full, from: name, loc });
    });
    nsOnlyImports(text).forEach((ns) => pending.push({ ns, from: name }));
  }
  return { name: path.basename(file), main: path.basename(file), dir: rootDir, files, notFound };
}
/* Splash: the loading animation (splash.html) while Chromium starts and the first window gets ready. Its dots go on
   while the app loads; when the window is ready it is shown and the splash is cut at once */
let splash = null;
function showSplash() {
  try {
    splash = new BrowserWindow({
      width: 440, height: 112, frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false, center: true,
      focusable: false, hasShadow: false, backgroundColor: '#00000000', icon: path.join(__dirname, 'build', 'icon.ico'),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    });
    splash.setMenu(null);
    splash.once('ready-to-show', () => { if (splash && !splash.isDestroyed()) splash.show(); });
    splash.on('closed', () => { splash = null; });
    splash.loadFile(path.join(__dirname, 'splash.html'));
    /* never longer than this, whatever happens */
    setTimeout(closeSplash, 60000);
  } catch (e) { splash = null; }
}
function closeSplash() { if (splash && !splash.isDestroyed()) splash.destroy(); splash = null; }
/* Runs fn and removes the splash right away */
function afterSplash(fn) {
  /* as inside the app: as soon as the window is ready the animation is cut (no closing of the logo) */
  fn(); closeSplash();
}
function revealVisor(win) {
  if (!win || win.isDestroyed() || win.isVisible()) return;
  afterSplash(() => {
    if (win.isDestroyed() || win.isVisible()) return;
    win.maximize();
    win.show();
  });
}
function openVisor(file) {
  let data;
  try { data = readXsdTree(file); } catch (e) { dialog.showErrorBox('XSD Easy', T('No se ha podido leer ') + file + ':\n' + e.message); return; }
  /* Laid out at the size of the screen from the start, so the diagram fits it when the window is maximized */
  const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const win = new BrowserWindow({
    x: wa.x, y: wa.y, width: wa.width, height: wa.height, minWidth: 480, minHeight: 320, show: false, backgroundColor: '#edf1f5', autoHideMenuBar: true,
    title: data.name + ' \u00b7 XSD Easy', icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') }
  });
  win.setMenu(null);
  visors.set(win.id, data);
  const id = win.id;
  win.webContents.setWindowOpenHandler(({ url }) => { if (url === 'about:blank') return aboutWindow(); if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (ev, url) => { if (!samePage(url)) ev.preventDefault(); });
  /* Shown (maximized) when the page has its file on screen ('visor:ready'); at most a few seconds later anyway */
  win.once('ready-to-show', () => setTimeout(() => revealVisor(win), 6000));
  win.on('closed', () => visors.delete(id));
  win.loadFile(pagePath, { query: { ventana: 'xvfs', visor: String(++visorSeq) }, hash: 'diagrama-xsd' });
}

const startFiles = xsdArgs(process.argv);
if (!app.requestSingleInstanceLock({ files: startFiles })) {
  app.quit();
} else {
  app.on('second-instance', (e, argv, cwd, extra) => {
    let list = extra && Array.isArray(extra.files) ? extra.files : xsdArgs(argv);
    if (list.length) { list.forEach(openVisor); return; }
    /* The app launched again without a file: the main window comes forward (or opens) */
    if (mainWindow && !mainWindow.isDestroyed()) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
    else createWindow();
  });
  app.whenReady().then(() => {
    showSplash();
    recent = new Recent(path.join(app.getPath('userData'), 'recientes.json'));
    /* Older versions could turn the folder of all workspaces into one: undo it while it is still empty */
    try { if (Workspace.unadopt(defaultDir())) recent.forget(defaultDir()); } catch (e) { /* leave it as it is */ }
    registerIpc();
    if (startFiles.length) startFiles.forEach(openVisor);
    else createWindow();
  });
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
