'use strict';
/** Verifica a sintaxe de todos os arquivos JS do projeto. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.js')) files.push(full);
  }
})(root);

let failed = 0;
for (const f of files) {
  try {
    new vm.Script(fs.readFileSync(f, 'utf8'), { filename: f });
  } catch (err) {
    failed++;
    console.error(`✗ ${path.relative(root, f)}: ${err.message}`);
  }
}
console.log(`${files.length - failed}/${files.length} arquivos verificados`);
process.exit(failed ? 1 : 0);
