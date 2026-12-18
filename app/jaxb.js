'use strict';
/*
 * XSD Easy - JAXB generator (plain Node, no Electron: main.js wires it to the window).
 *
 * Runs the xjc of a JDK (or of JAXB RI) the same way as by hand:
 *   xjc -d "<output folder>" -b bindings.xjb A.xsd B.xsd
 * The XSD files and bindings.xjb are written to a temporary folder that is used as the working folder,
 * so the schemaLocation of bindings.xjb are plain file names. The temporary folder is removed afterwards.
 */
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const XJC_NAME = /^xjc(\.exe|\.bat|\.cmd|\.sh)?$/i;
const MAX_OUT = 4 * 1024 * 1024;

function isXjc(p) { return !!p && XJC_NAME.test(path.basename(String(p))); }

/* Console output: UTF-8 when it is valid, otherwise the Windows code page (close to latin1 for Spanish) */
function decode(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return buf.toString('latin1'); }
}

/* Only a plain file name (the XSD are copied flat, as they are in the xsd/ folder of a workspace) */
function flatName(n) {
  const b = path.basename(String(n || '').replace(/\\/g, '/'));
  return b.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/^\.+/, '');
}

/* Name of a generation folder: letters, digits, dot, dash and underscore */
function folderName(n) {
  const s = String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+|[._]+$/g, '');
  return s.slice(0, 80) || 'jaxb';
}

/* A folder that does not exist yet: base, base_2, base_3... */
function uniqueDir(parent, name) {
  let n = folderName(name), p = path.join(parent, n), i = 2;
  while (fs.existsSync(p)) { p = path.join(parent, n + '_' + i); i++; }
  return p;
}

function quoteArg(a) { return /[\s"&()^%!]/.test(a) || !a ? '"' + String(a).replace(/"/g, '') + '"' : String(a); }
function commandLine(exe, args) { return [quoteArg(exe)].concat(args.map(quoteArg)).join(' '); }

/* Runs a program and collects what it writes (stdout and stderr together, in order) */
function run(exe, args, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    let done = false, timedOut = false, size = 0, child;
    const chunks = [];
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); resolve(Object.assign({ out: decode(Buffer.concat(chunks)), timedOut }, r)); };
    const win = process.platform === 'win32', script = /\.(bat|cmd)$/i.test(exe);
    try {
      if (win && script) {
        /* .bat / .cmd only run through cmd.exe; every argument goes quoted */
        const line = ['"' + exe + '"'].concat(args.map((a) => '"' + String(a).replace(/"/g, '') + '"')).join(' ');
        child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + line + '"'], { cwd: opts.cwd, windowsVerbatimArguments: true, windowsHide: true });
      } else if (/\.sh$/i.test(exe)) {
        child = spawn('sh', [exe].concat(args), { cwd: opts.cwd });
      } else {
        child = spawn(exe, args, { cwd: opts.cwd, windowsHide: true });
      }
    } catch (e) { resolve({ code: -1, out: '', error: e.message }); return; }
    const take = (d) => { if (size < MAX_OUT) { chunks.push(d); size += d.length; } };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch (e) { /* already gone */ } }, opts.timeout || 300000);
    child.on('error', (e) => finish({ code: -1, error: e.code === 'ENOENT' ? 'No se encuentra el programa: ' + exe : e.message }));
    child.on('close', (code) => finish({ code: code == null ? -1 : code }));
  });
}

/* xjc -version: tells whether the file works and which JAXB it is (2.x javax, 3.x / 4.x jakarta) */
async function version(exe) {
  if (!exe) return { ok: false, text: 'Falta la ruta de XJC.' };
  if (!isXjc(exe)) return { ok: false, text: 'El archivo elegido no es XJC (se espera xjc.exe, xjc.bat o xjc.sh).' };
  if (!fs.existsSync(exe)) return { ok: false, text: 'No existe: ' + exe };
  const r = await run(exe, ['-version'], { timeout: 60000 });
  const text = (r.out || '').trim();
  const m = /xjc\s+(?:version\s+)?"?(\d+)\.(\d+)/i.exec(text) || /(?:^|\s)(\d+)\.(\d+)\.\d+/.exec(text);
  const major = m ? Number(m[1]) : null;
  /* xjc of JDK 8 prints its version and still ends with an error code: what counts is that it answers with its version */
  const ok = !r.error && !r.timedOut && (/xjc\s+(?:version\s+)?"?\d+\.\d+/i.test(text) || (r.code === 0 && /xjc/i.test(text)));
  return { ok, code: r.code, text: r.error ? r.error + (text ? '\n' + text : '') : text, major };
}

/* Places where a JDK or JAXB RI usually is, with its bin folder */
function candidates() {
  const out = [], seen = new Set(), win = process.platform === 'win32';
  const names = win ? ['xjc.exe', 'xjc.bat', 'xjc.cmd'] : ['xjc', 'xjc.sh'];
  const add = (binDir) => {
    for (const n of names) {
      const p = path.join(binDir, n), k = win ? p.toLowerCase() : p;
      if (seen.has(k)) continue;
      try { if (fs.statSync(p).isFile()) { seen.add(k); out.push(p); } } catch (e) { /* not there */ }
    }
  };
  ['JAVA_HOME', 'JDK_HOME', 'JAXB_HOME'].forEach((k) => { if (process.env[k]) add(path.join(process.env[k], 'bin')); });
  (process.env.PATH || '').split(path.delimiter).forEach((d) => { if (d) add(d.replace(/^"|"$/g, '')); });
  const roots = win
    ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432, 'C:\\Java', process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]
    : ['/usr/lib/jvm', '/opt', '/Library/Java/JavaVirtualMachines'];
  const vendors = ['Java', 'Eclipse Adoptium', 'Eclipse Foundation', 'AdoptOpenJDK', 'Zulu', 'Amazon Corretto', 'Microsoft', 'BellSoft', 'Semeru', 'IBM', 'OpenJDK', ''];
  const seenRoot = new Set();
  for (const r of roots.filter(Boolean)) {
    for (const v of vendors) {
      const base = v ? path.join(r, v) : r, key = win ? base.toLowerCase() : base;
      if (seenRoot.has(key)) continue;
      seenRoot.add(key);
      let list = [];
      try { list = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch (e) { continue; }
      for (const d of list.slice(0, 300)) { add(path.join(base, d, 'bin')); add(path.join(base, d, 'Contents', 'Home', 'bin')); }
    }
  }
  return out;
}

/* Files written in a folder since a moment (relative paths, '/' separated) */
async function writtenSince(dir, t0) {
  const out = [];
  const walk = async (d) => {
    let entries = [];
    try { entries = await fsp.readdir(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { await walk(full); continue; }
      try { const st = await fsp.stat(full); if (st.mtimeMs >= t0) out.push(path.relative(dir, full).split(path.sep).join('/')); } catch (err) { /* gone */ }
    }
  };
  await walk(dir);
  return out.sort();
}

async function isEmptyDir(dir) {
  try { return (await fsp.readdir(dir)).filter((n) => !/^(\.|desktop\.ini$|thumbs\.db$)/i.test(n)).length === 0; } catch (e) { return true; }
}

/*
 * o: { exe, files: [{ name, text }], bindings (text or null), out (absolute folder), extra: [args], record: bool }
 * record: also keeps bindings.xjb and xjc.log in the output folder (generations inside a workspace).
 */
async function generate(o) {
  if (!isXjc(o.exe)) throw new Error('El archivo elegido no es XJC (se espera xjc.exe, xjc.bat o xjc.sh).');
  if (!fs.existsSync(o.exe)) throw new Error('No existe: ' + o.exe);
  const files = (o.files || []).map((f) => ({ name: flatName(f.name), text: f.text })).filter((f) => f.name);
  if (!files.length) throw new Error('No hay ning\u00fan XSD.');
  const stage = await fsp.mkdtemp(path.join(os.tmpdir(), 'xsdeasy-xjc-'));
  try {
    for (const f of files) await fsp.writeFile(path.join(stage, f.name), typeof f.text === 'string' ? f.text : Buffer.from(f.text || ''));
    const args = ['-d', o.out];
    (o.extra || []).forEach((a) => { if (a) args.push(String(a)); });
    if (o.bindings) { await fsp.writeFile(path.join(stage, 'bindings.xjb'), o.bindings, 'utf8'); args.push('-b', 'bindings.xjb'); }
    files.forEach((f) => args.push(f.name));
    await fsp.mkdir(o.out, { recursive: true });
    const t0 = Date.now() - 2000;
    const r = await run(o.exe, args, { cwd: stage, timeout: o.timeout });
    const written = await writtenSince(o.out, t0);
    const java = written.filter((p) => /\.java$/i.test(p));
    const ok = r.code === 0 && !r.error && !r.timedOut;
    const command = commandLine(o.exe, args);
    /* A failed generation inside the workspace leaves no empty folder behind (its output is shown on screen) */
    if (o.record && !ok && !written.length) {
      await fsp.rm(o.out, { recursive: true, force: true }).catch(() => {});
      return { ok, code: r.code, out: r.out || '', error: r.error || (r.timedOut ? 'XJC no ha terminado a tiempo y se ha detenido.' : null), java: 0, files: [], command, path: null, removed: true };
    }
    if (o.record) {
      try {
        if (o.bindings) await fsp.writeFile(path.join(o.out, 'bindings.xjb'), o.bindings, 'utf8');
        /* xjc.log in the language of the app (main.js keeps it in global.xsdEasyLang) */
        const en = global.xsdEasyLang && global.xsdEasyLang !== 'es';
        const log = ['XSD Easy - ' + new Date().toISOString(), '',
          en ? 'Command (run in a temporary folder with the XSD files and bindings.xjb):' : 'Comando (ejecutado en una carpeta temporal con los XSD y bindings.xjb):', command, '',
          (en ? 'XJC output (code ' : 'Salida de XJC (c\u00f3digo ') + r.code + '):', r.out || (en ? '(no output)' : '(sin salida)'), ''].join('\r\n');
        await fsp.writeFile(path.join(o.out, 'xjc.log'), '\ufeff' + log, 'utf8');
      } catch (e) { /* the classes are what matters */ }
    }
    return { ok, code: r.code, out: r.out || '', error: r.error || (r.timedOut ? 'XJC no ha terminado a tiempo y se ha detenido.' : null), java: java.length, files: java.slice(0, 400), command, path: o.out };
  } finally {
    await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { isXjc, version, candidates, generate, uniqueDir, folderName, isEmptyDir, commandLine, run };
