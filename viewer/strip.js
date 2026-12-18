'use strict';
/* XSD Easy Viewer: makes viewer.html (the page that goes in the .exe) from index.html (the whole page of XSD Easy),
   keeping only the modules the visor uses. No dependencies: node strip.js (npm run build runs it first).

   How index.html is marked (comments, so XSD Easy itself does not change at all):
     <script data-mod="name"> ... </script>          a whole script belongs to one module
     /*@mod name*\/ ... /*@end name*\/                 part of a script or of the styles
     <!--@mod name--> ... <!--@end name-->             part of the HTML
   A module not in KEEP is left out. A script without data-mod stops the build (so nothing new slips in unseen), and
   so does any of the FORBIDDEN texts still found in the result. */
const fs = require('fs');
const path = require('path');

const KEEP = ['base', 'xsd', 'wsdl', 'diagram', 'val', 'visor', 'i18n'];
/* Texts that only the other tools have: if one is still there, something was not marked */
const FORBIDDEN = ['CREATE TABLE', 'INSERT INTO', 'xjc', 'parseInserts', 'generateSql', 'renderEditor', 'Sql2Ex.convert', 'csvExportSql',
  'AppBus.designer =', 'AppBus.cmp =', 'AppBus.mapApi =', 'AppBus.jaxb =', 'AppBus.example =', 'startChoice', 'workspace.json', 'mapeo.borrador',
  'xsd2sql-diseno', 'jaxb:run', 'ws:snapshot', 'Generador JAXB', 'OdtFacet', 'tplList'];

const SRC = path.join(__dirname, process.argv[2] || 'index.html');
const OUT = path.join(__dirname, process.argv[3] || 'viewer.html');

function fail(msg) { console.error('strip.js: ' + msg); process.exit(1); }
function lineOf(text, i) { return text.slice(0, i).split('\n').length; }

let h = fs.readFileSync(SRC, 'utf8');
const before = h.length, dropped = {};
function note(name, n) { dropped[name] = (dropped[name] || 0) + n; }

/* 1. Whole scripts */
let unmarked = [];
h = h.replace(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g, (all, attrs, body, at) => {
  const m = /\sdata-mod="([^"]+)"/.exec(attrs || '');
  if (!m) { unmarked.push(lineOf(h, at)); return all; }
  const mods = m[1].trim().split(/\s+/);
  if (mods.some((x) => KEEP.includes(x))) return all;
  note(mods.join('+'), all.length);
  return '';
});
if (unmarked.length) fail('scripts sin data-mod en las lineas ' + unmarked.join(', ') + ' de ' + path.basename(SRC) + '.');

/* 2. Regions (innermost first, so they can be nested) */
const RX = [
  /\/\*@mod ([\w-]+)\*\/([\s\S]*?)\/\*@end \1\*\//,
  /<!--@mod ([\w-]+)-->([\s\S]*?)<!--@end \1-->/
];
let changed = true;
while (changed) {
  changed = false;
  for (const rx of RX) {
    const g = new RegExp(rx.source, 'g');
    h = h.replace(g, (all, name, inner) => {
      if (/\/\*@mod |<!--@mod /.test(inner)) return all;   /* has another region inside: that one first */
      changed = true;
      if (KEEP.includes(name)) return inner;
      note(name, all.length);
      return '';
    });
  }
}
const left = /\/\*@(mod|end) [\w-]+\*\/|<!--@(mod|end) [\w-]+-->/.exec(h);
if (left) fail('marca sin pareja cerca de la linea ' + lineOf(h, left.index) + ': ' + left[0]);

/* 3. Nothing of the other tools may remain */
/* (the language dictionaries are data: they name every tool, so they are not looked at) */
const code = h.replace(/<script data-mod="i18n">\/\*@i18n-[\s\S]*?<\/script>/g, '');
const found = FORBIDDEN.filter((t) => code.includes(t));
if (found.length) fail('el resultado todavia contiene: ' + found.join(', ') + ' (falta marcar algo en ' + path.basename(SRC) + ').');

fs.writeFileSync(OUT, h, 'utf8');
const kb = (n) => Math.round(n / 1024) + ' KB';
console.log('viewer.html: ' + kb(h.length) + ' (de ' + kb(before) + '). Quitado: ' +
  Object.keys(dropped).sort().map((k) => k + ' ' + kb(dropped[k])).join(', '));
