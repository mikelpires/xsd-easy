const { app, BrowserWindow, Menu, ipcMain, dialog, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

/* XSD Easy Viewer: only the XSD / WSDL visor of XSD Easy. Every file opens in a window of its own (diagram, WSDL
   panel, "Validar XML" and "Resumen"); there is no main window, no workspace and nothing is written to the disk
   except what the user saves (summary, PDF, drawings). */
const APP_NAME = 'XSD Easy Viewer';
const visors = new Map();   /* window id -> { name, main, dir, files: [{ name, bytes }], notFound: [...] } */
let visorSeq = 0;
let picking = false;

/* viewer.html (only the visor part of XSD Easy, see strip.js) and its address, to tell our own page from anything else */
const pagePath = path.join(__dirname, 'viewer.html');   /* made by strip.js from index.html */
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

/* Language of the native dialogs: the one of the page (Spanish, or English for any other) */
let lang = 'es';
const EN = {
  'Abrir XSD o WSDL': 'Open XSD or WSDL', 'Abrir': 'Open', 'Esquemas XSD y servicios WSDL': 'XSD schemas and WSDL services',
  'Todos los archivos': 'All files', 'Exportar PDF': 'Export PDF', 'No se ha podido leer ': 'Could not read '
};
function T(s) { return lang !== 'es' && EN[s] ? EN[s] : s; }
/* The file dialog ("Abrir..." or Ctrl+O in a visor): one or more .xsd / .wsdl. The first one goes into the window that
   asked if it is still empty; the others, each into a new window. */
async function pickAndOpen(parent) {
  if (picking) return 0;
  picking = true;
  try {
    const opts = {
      title: T('Abrir XSD o WSDL'), buttonLabel: T('Abrir'),
      filters: [{ name: T('Esquemas XSD y servicios WSDL'), extensions: ['xsd', 'wsdl'] }, { name: T('Todos los archivos'), extensions: ['*'] }],
      properties: ['openFile', 'multiSelections']
    };
    const r = parent && !parent.isDestroyed() ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths.length) return 0;
    return openFiles(r.filePaths, parent);
  } finally {
    picking = false;
  }
}
/* Files dropped on a visor: only real .xsd / .wsdl / .xml files with an absolute path */
function validPaths(list) {
  return (Array.isArray(list) ? list : []).slice(0, 50).filter((p) => typeof p === 'string' && path.isAbsolute(p) && /\.(xsd|wsdl|xml)$/i.test(p))
    .filter((p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
}

function registerIpc() {
  /* A visor asks for its XSD (and the ones it depends on, read from the disk) */
  /* The visor has its XSD on screen: the window can be shown */
  /* The page says which language it uses (on start and whenever it changes in its settings) */
  ipcMain.on('app:lang', (e, id) => { lang = String(id || 'es'); });
  ipcMain.on('visor:ready', (e) => revealVisor(BrowserWindow.fromWebContents(e.sender)));
  ipcMain.handle('visor:get', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    return win && visors.has(win.id) ? visors.get(win.id) : null;
  });
  /* "Abrir..." in a visor (or Ctrl+O): more files, each in its window */
  ipcMain.handle('visor:pick', (e) => pickAndOpen(BrowserWindow.fromWebContents(e.sender)));
  /* Files dropped on a visor window */
  ipcMain.handle('visor:open', (e, paths) => openFiles(validPaths(paths), BrowserWindow.fromWebContents(e.sender)));
  /* "Exportar PDF" of the summary: Chromium prints the page (scripts off) in a hidden window, saved where the user says */
  ipcMain.handle('pdf:save', async (e, html, name) => {
    if (typeof html !== 'string' || html.length > 64 * 1024 * 1024) return { error: 'contenido no valido' };
    const parent = BrowserWindow.fromWebContents(e.sender);
    const safe = (String(name || 'resumen.pdf').replace(/[\\/:*?"<>|]+/g, '_').replace(/\.pdf$/i, '') || 'resumen') + '.pdf';
    let dir; try { dir = app.getPath('documents'); } catch (x) { dir = app.getPath('home'); }
    const opts = { title: T('Exportar PDF'), defaultPath: path.join(dir, safe), filters: [{ name: 'PDF', extensions: ['pdf'] }] };
    const r = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return { canceled: true };
    const tmp = path.join(app.getPath('temp'), 'xsd-easy-viewer-resumen-' + process.pid + '-' + Date.now() + '.html');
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
}

/* More room for the page's JavaScript memory (large XML batches); the default limit can be lower */
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=4096');

/* ---------- Reading a .xsd / .wsdl and everything it depends on (same code as XSD Easy) ----------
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
function readOrWarn(file) {
  try { return readXsdTree(file); } catch (e) { dialog.showErrorBox(APP_NAME, T('No se ha podido leer ') + file + ':\n' + e.message); return null; }
}
function isEmptyVisor(win) { const d = win && !win.isDestroyed() ? visors.get(win.id) : null; return !!(d && d.empty); }
/* Opens files: the first one in the empty window given (if any), the others in new windows */
function openFiles(files, into) {
  let n = 0;
  (files || []).forEach((file) => {
    const data = readOrWarn(file);
    if (!data) return;
    n++;
    if (isEmptyVisor(into)) {
      visors.set(into.id, data);
      into.setTitle(data.name + ' \u00b7 ' + APP_NAME);
      into.webContents.reload();
      into = null;
    } else visorWindow(data);
  });
  return n;
}
/* The visor with nothing loaded: started without a file (portable, start menu); "Abrir..." fills it */
function openEmpty() { visorWindow({ empty: true, name: '' }); }
function visorWindow(data) {
  /* Laid out at the size of the screen from the start, so the diagram fits it when the window is maximized */
  const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const win = new BrowserWindow({
    x: wa.x, y: wa.y, width: wa.width, height: wa.height, minWidth: 480, minHeight: 320, show: false, backgroundColor: '#edf1f5', autoHideMenuBar: true,
    title: data.empty ? APP_NAME : data.name + ' \u00b7 ' + APP_NAME, icon: path.join(__dirname, 'build', 'icon.ico'),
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
  return win;
}

const startFiles = xsdArgs(process.argv);
if (!app.requestSingleInstanceLock({ files: startFiles })) {
  app.quit();
} else {
  /* Another double click while it is running: the file opens in this same app (in the empty visor if there is one) */
  app.on('second-instance', (e, argv, cwd, extra) => {
    const list = extra && Array.isArray(extra.files) ? extra.files : xsdArgs(argv);
    const wins = BrowserWindow.getAllWindows().filter((w) => visors.has(w.id));
    if (list.length) { openFiles(list, wins.filter(isEmptyVisor)[0] || null); return; }
    /* Launched again without a file: the last visor comes forward (an empty one if none is open) */
    const last = wins[wins.length - 1];
    if (last) { if (last.isMinimized()) last.restore(); last.focus(); } else openEmpty();
  });
  app.whenReady().then(() => {
    showSplash();
    Menu.setApplicationMenu(null);
    registerIpc();
    /* With files (double click, "Abrir con", dropped on the .exe): their visors. Without (portable, start menu): the
       empty visor, where "Abrir..." chooses the file */
    if (!startFiles.length || !openFiles(startFiles, null)) openEmpty();
  });
}
app.on('window-all-closed', () => app.quit());
