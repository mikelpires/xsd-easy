'use strict';
/*
 * XSD Easy - workspaces on disk (plain Node, no Electron: main.js wires it to the window).
 *
 * A workspace is a folder:
 *   workspace.json   tool, database engine, main XSD and root element
 *   xsd/             the XSD files
 *   sql/esquema.sql  CREATE TABLE of the database
 *   diseno.json      table design of the ER designer
 *   mapeo.json       column -> field mapping of the XML generator
 *   datos/           INSERT / CSV data files
 *   xml/             generated XML (the user picks the exact folder every time)
 *   jaxb.json        Java package of each XSD for the JAXB generator
 *   ejemplo.json     options and own values of the example XML (XML generator)
 *   jaxb/            Java classes made by xjc, one folder per generation
 *
 * Every path that comes from the page is relative to the workspace and is checked so it can never leave it.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const MARKER = 'workspace.json';
const FOLDERS = ['xsd', 'comparar', 'sql', 'datos', 'xml', 'jaxb'];
const READ_DIRS = ['xsd', 'comparar', 'sql', 'datos'];
const READ_FILES = ['diseno.json', 'mapeo.json', 'diseno.borrador.json', 'mapeo.borrador.json', 'jaxb.json', 'ejemplo.json'];
const WATCH_IGNORE = /^(xml\/|jaxb\/|\.|~\$)|(^|\/)(\.[^/]*|~\$[^/]*|[^/]*\.tmp|[^/]*~)$/i;
const MAX_FILE = 200 * 1024 * 1024;

function sha1(buf) { return crypto.createHash('sha1').update(buf).digest('hex'); }
function toBuffer(data) {
  if (data == null) return Buffer.alloc(0);
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  return Buffer.from(String(data), 'utf8');
}
function relOf(root, abs) { return path.relative(root, abs).split(path.sep).join('/'); }
function samePath(a, b) {
  const x = path.resolve(a), y = path.resolve(b);
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}
function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}
/* Entries of a folder that a user would consider "content" (hidden and system files do not count) */
function visibleEntries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.') && !/^(desktop\.ini|thumbs\.db)$/i.test(e.name));
  } catch (e) { return []; }
}
/* Workspaces found below a folder (a few levels down, bounded so huge folders do not stall the app) */
function workspacesBelow(dir, depth, budget) {
  const out = [];
  budget = budget || { n: 4000 };
  const walk = (d, level) => {
    if (level > depth || budget.n <= 0) return;
    for (const e of visibleEntries(d)) {
      if (!e.isDirectory() || --budget.n <= 0) continue;
      const sub = path.join(d, e.name);
      if (Workspace.isWorkspace(sub)) out.push(sub); else walk(sub, level + 1);
    }
  };
  walk(dir, 1);
  return out;
}

class Workspace {
  constructor(root) {
    this.root = path.resolve(root);
    this.name = path.basename(this.root);
    this.own = new Map();      /* rel -> sha1 of what this app wrote last (or null when it removed the file) */
    this.watcher = null;
    this.timers = new Map();
  }

  /* Absolute path of a relative one, refusing anything outside the workspace */
  abs(rel) {
    const raw = String(rel || '').replace(/\\/g, '/');
    if (/^[a-zA-Z]:/.test(raw) || raw.startsWith('/')) throw new Error('Ruta no permitida: ' + rel);
    const clean = raw;
    if (!clean || clean.split('/').some((p) => p === '..' || p === '' || p === '.')) throw new Error('Ruta no permitida: ' + rel);
    const full = path.resolve(this.root, clean);
    if (full !== this.root && !full.startsWith(this.root + path.sep)) throw new Error('Ruta fuera del workspace: ' + rel);
    return full;
  }

  /* Creates the folder structure (also on an existing folder, which is adopted) */
  static async init(root, meta) {
    const ws = new Workspace(root);
    await fsp.mkdir(ws.root, { recursive: true });
    for (const f of FOLDERS) await fsp.mkdir(path.join(ws.root, f), { recursive: true });
    const marker = path.join(ws.root, MARKER);
    if (!fs.existsSync(marker)) {
      const m = Object.assign({ formato: 'xsd-easy-workspace', version: 1 }, meta || {});
      await fsp.writeFile(marker, JSON.stringify(m, null, 2), 'utf8');
    }
    return ws;
  }

  static isWorkspace(dir) { try { return fs.statSync(path.join(dir, MARKER)).isFile(); } catch (e) { return false; } }

  /*
   * Why a folder can not be a workspace (null when it can). A workspace must be a folder of its own:
   * never a system folder, never the folder that holds all the workspaces, never a folder with other
   * workspaces inside nor a folder inside another workspace. opts: { protect: [folders], creating: bool }
   */
  static problem(dir, opts) {
    opts = opts || {};
    const p = path.resolve(dir), name = path.basename(p) || p;
    if (path.parse(p).root === p || p.length <= 3) return 'No se puede usar la ra\u00edz de una unidad (' + p + ') como workspace.';
    const prot = (opts.protect || []).filter(Boolean);
    for (const q of prot) {
      if (samePath(p, q)) {
        return opts.workspacesHome && samePath(p, opts.workspacesHome)
          ? '\u00ab' + name + '\u00bb es la carpeta donde se guardan todos tus workspaces, no un workspace. Entra en la carpeta de uno de ellos y \u00e1brela, o crea uno nuevo.'
          : '\u00ab' + name + '\u00bb es una carpeta del sistema y no se puede usar como workspace. Elige o crea una carpeta propia para el proyecto.';
      }
    }
    for (const q of prot) {
      if (isInside(q, p)) return '\u00ab' + name + '\u00bb contiene carpetas del sistema y no se puede usar como workspace.';
    }
    for (let up = path.dirname(p); up && up !== path.dirname(up); up = path.dirname(up)) {
      /* the folder of all workspaces may carry a stray marker from older versions: it does not count */
      if (opts.workspacesHome && samePath(up, opts.workspacesHome)) continue;
      if (Workspace.isWorkspace(up)) return '\u00ab' + name + '\u00bb est\u00e1 dentro del workspace \u00ab' + path.basename(up) + '\u00bb. Un workspace no puede ir dentro de otro.';
    }
    const below = workspacesBelow(p, 3);
    if (below.length) {
      const list = below.slice(0, 4).map((d) => path.basename(d)).join(', ') + (below.length > 4 ? '\u2026' : '');
      return '\u00ab' + name + '\u00bb contiene otros workspaces (' + list + '). \u00c1brelos por separado; esta carpeta no puede ser un workspace.';
    }
    if (opts.creating) {
      if (fs.existsSync(p) && !Workspace.isWorkspace(p) && visibleEntries(p).length) {
        return 'La carpeta \u00ab' + name + '\u00bb ya existe y tiene otros archivos. Elige un nombre nuevo para el workspace.';
      }
    } else if (!Workspace.isWorkspace(p)) {
      return '\u00ab' + name + '\u00bb no es un workspace de XSD Easy (no tiene workspace.json). Elige la carpeta de un workspace o crea uno nuevo.';
    }
    return null;
  }

  /*
   * Undo a folder wrongly turned into a workspace (older versions accepted any folder): the marker and the
   * workspace folders are removed only while they are empty, so nothing the user made is touched.
   */
  static unadopt(dir) {
    const p = path.resolve(dir);
    if (!Workspace.isWorkspace(p)) return false;
    for (const f of FOLDERS) if (visibleEntries(path.join(p, f)).length) return false;
    for (const f of READ_FILES) if (fs.existsSync(path.join(p, f))) return false;
    for (const f of FOLDERS) { try { fs.rmdirSync(path.join(p, f)); } catch (e) { /* not there */ } }
    try { fs.unlinkSync(path.join(p, MARKER)); } catch (e) { return false; }
    return true;
  }

  async readMeta() {
    try { return JSON.parse(await fsp.readFile(path.join(this.root, MARKER), 'utf8')); } catch (e) { return null; }
  }

  /* Files of a folder, recursively; exts like ['.xml'] or null for all */
  async list(relDir, exts, recursive) {
    const base = relDir ? this.abs(relDir) : this.root, out = [];
    const walk = async (dir) => {
      let entries = [];
      try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (e.name.startsWith('.') || e.name.startsWith('~$')) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (recursive) await walk(full); continue; }
        if (!e.isFile()) continue;
        if (exts && !exts.includes(path.extname(e.name).toLowerCase())) continue;
        out.push(full);
      }
    };
    await walk(base);
    return out;
  }

  async readFile(rel) {
    const full = this.abs(rel), st = await fsp.stat(full);
    if (st.size > MAX_FILE) throw new Error(rel + ' es demasiado grande (' + Math.round(st.size / 1048576) + ' MB).');
    return fsp.readFile(full);
  }

  /* Everything the page needs to rebuild its state */
  async snapshot() {
    const files = [];
    for (const d of READ_DIRS) {
      for (const full of await this.list(d, null, true)) {
        const rel = relOf(this.root, full), st = await fsp.stat(full);
        if (st.size > MAX_FILE) continue;
        files.push({ rel, bytes: await fsp.readFile(full) });
      }
    }
    for (const f of READ_FILES) {
      const full = path.join(this.root, f);
      if (fs.existsSync(full)) files.push({ rel: f, bytes: await fsp.readFile(full) });
    }
    return { root: this.root, name: this.name, meta: await this.readMeta(), files };
  }

  async readDir(relDir, exts) {
    const out = [];
    for (const full of await this.list(relDir, exts, true)) {
      const st = await fsp.stat(full);
      if (st.size > MAX_FILE) continue;
      out.push({ rel: relOf(this.root, full), bytes: await fsp.readFile(full) });
    }
    return out;
  }

  /* Writes only when the content changes; remembers it so the watcher does not report the app's own writes */
  async write(rel, data) {
    const full = this.abs(rel), buf = toBuffer(data), h = sha1(buf);
    try { const cur = await fsp.readFile(full); if (sha1(cur) === h) { this.own.set(rel, h); return false; } } catch (e) { /* new file */ }
    await fsp.mkdir(path.dirname(full), { recursive: true });
    this.own.set(rel, h);
    const tmp = full + '.' + process.pid + '.tmp';
    await fsp.writeFile(tmp, buf);
    await fsp.rename(tmp, full);
    return true;
  }

  /* trash: function(absPath) -> Promise (the OS recycle bin in Electron); plain delete otherwise */
  async remove(rel, trash) {
    const full = this.abs(rel);
    if (!fs.existsSync(full)) return false;
    this.own.set(rel, null);
    if (trash) await trash(full); else await fsp.rm(full, { force: true });
    return true;
  }

  /* Removes everything in the workspace except workspace.json and leaves the empty folders */
  /* "Empezar de cero": only what the app manages goes away (its folders and files); anything else the user
     keeps in the folder is left alone */
  async empty(trash) {
    const names = FOLDERS.concat(READ_FILES);
    for (const n of names) {
      const full = path.join(this.root, n);
      if (!fs.existsSync(full)) continue;
      if (trash) await trash(full); else await fsp.rm(full, { recursive: true, force: true });
    }
    for (const f of FOLDERS) await fsp.mkdir(path.join(this.root, f), { recursive: true });
    this.own.clear();
    return true;
  }

  /* Reports files changed by other programs: cb({ rel, exists }) */
  watch(cb) {
    this.unwatch();
    try {
      this.watcher = fs.watch(this.root, { recursive: true }, (evt, name) => {
        if (!name) return;
        const rel = String(name).split(path.sep).join('/');
        if (WATCH_IGNORE.test(rel) || rel === MARKER) return;
        clearTimeout(this.timers.get(rel));
        this.timers.set(rel, setTimeout(() => { this.timers.delete(rel); this.check(rel, cb); }, 350));
      });
      this.watcher.on('error', () => { /* folder gone or not watchable: keep working without it */ });
    } catch (e) { this.watcher = null; }
  }
  async check(rel, cb) {
    let full;
    try { full = this.abs(rel); } catch (e) { return; }
    let st = null;
    try { st = await fsp.stat(full); } catch (e) { st = null; }
    if (st && st.isDirectory()) return;
    const own = this.own.get(rel);
    if (!st) { if (own === null) return; cb({ rel, exists: false }); return; }
    let h = null;
    try { h = sha1(await fsp.readFile(full)); } catch (e) { return; }
    if (own !== undefined && own === h) return;
    this.own.set(rel, h);
    cb({ rel, exists: true });
  }
  unwatch() {
    if (this.watcher) { try { this.watcher.close(); } catch (e) { /* already closed */ } }
    this.watcher = null;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}

/* Recent workspaces, kept in a JSON file of the app's own data folder */
class Recent {
  constructor(file, max) { this.file = file; this.max = max || 10; }
  load() {
    let list = [];
    try { list = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    return list.filter((r) => r && r.path && fs.existsSync(r.path));
  }
  save(list) {
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(list.slice(0, this.max), null, 2)); } catch (e) { /* not critical */ }
  }
  touch(dir) {
    const p = path.resolve(dir), list = this.load().filter((r) => path.resolve(r.path) !== p);
    list.unshift({ path: p, name: path.basename(p), opened: new Date().toISOString() });
    this.save(list);
    return list.slice(0, this.max);
  }
  forget(dir) { const p = path.resolve(dir); const list = this.load().filter((r) => path.resolve(r.path) !== p); this.save(list); return list; }
}

/* Writes a set of files into a folder chosen by the user (generated XML): several at a time, each folder created once */
async function writeFolder(dir, files) {
  const base = path.resolve(dir);
  await fsp.mkdir(base, { recursive: true });
  const jobs = [], dirs = new Set([base]);
  for (const f of files) {
    const name = String(f.name || '').replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/^[\\/]+/, '');
    const full = path.resolve(base, name);
    if (!full.startsWith(base + path.sep)) continue;
    jobs.push({ full, data: f.data });
  }
  for (const j of jobs) {
    const d = path.dirname(j.full);
    if (!dirs.has(d)) { await fsp.mkdir(d, { recursive: true }); dirs.add(d); }
  }
  const LIMIT = 24;
  let next = 0;
  const worker = async () => { while (next < jobs.length) { const j = jobs[next++]; await fsp.writeFile(j.full, toBuffer(j.data)); } };
  await Promise.all(Array.from({ length: Math.min(LIMIT, jobs.length) }, worker));
  return jobs.length;
}

module.exports = { Workspace, Recent, writeFolder, toBuffer, FOLDERS };
