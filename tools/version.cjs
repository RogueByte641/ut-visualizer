'use strict';

// Change the worker URL's content whenever its offline app shell changes.
// Normalize source line endings for clones on Windows and Unix.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const code = read('sw.js');
const marker = /const VERSION = '([a-f0-9]{12})';/;
const actual = code.match(marker)?.[1];
if (!actual) throw new Error('Missing service worker version.');
const assets = [...code.match(/const ASSETS = \[([\s\S]*?)\];/)[1].matchAll(/'(\.\/[^']*)'/g)].map(m => m[1]);
const digest = createHash('sha256').update(code.replace(marker, 'const VERSION = "";'));
for (const name of assets) {
  if (name === './') continue;
  if (name.includes('..')) throw new Error('Unexpected app shell path.');
  digest.update(name + '\0');
  digest.update(name.endsWith('.png') ? fs.readFileSync(path.join(root, name)) : read(name));
}
const expected = digest.digest('hex').slice(0, 12);

if (require.main === module) {
  if (process.argv.includes('--write')) {
    fs.writeFileSync(path.join(root, 'sw.js'), code.replace(marker, "const VERSION = '" + expected + "';"));
  } else if (actual !== expected) {
    throw new Error('App shell changed. Run node tools/version.cjs --write before publishing.');
  }
  console.log('Offline app shell ' + expected + ' with ' + assets.length + ' URLs');
}
module.exports = { expected, actual, assets };
