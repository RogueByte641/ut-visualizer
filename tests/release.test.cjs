'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { expected, actual, assets } = require('../tools/version.cjs');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');

test('offline revision includes every deployable asset and agrees with the worker', () => {
  assert.equal(actual, expected, 'Regenerate the revision with node tools/version.cjs --write');
  assert.equal(new Set(assets).size, assets.length);
  for (const folder of ['assets', 'css', 'js']) {
    for (const item of fs.readdirSync(path.join(root, folder))) {
      const name = './' + folder + '/' + item;
      assert.ok(assets.includes(name), 'Missing offline dependency ' + name);
    }
  }
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  for (const { src, sizes } of manifest.icons) {
    assert.ok(assets.includes('./' + src.replace(/^\.\//, '')));
    const png = fs.readFileSync(path.join(root, src));
    assert.equal(png.readUInt32BE(0), 0x89504e47);
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), sizes);
  }
  const resources = [...html.matchAll(/<(?:img|link|script)\b[^>]*(?:src|href)="([^"]+)"/g)];
  for (const [, file] of resources) assert.ok(assets.includes(file), 'Uncached asset ' + file);
});

test('page scripts are local and parse, controls have unique IDs and references resolve', () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, refs] of html.matchAll(/\s(?:aria-labelledby|aria-controls|aria-describedby|for)="([^"]+)"/g)) {
    for (const id of refs.split(' ')) assert.ok(ids.includes(id), 'No element for ' + id);
  }
  assert.doesNotMatch(html, /<script(?! src="\.\/js\/)|\son\w+\s*=/i);
  for (const file of [...assets, 'sw.js'].filter(f => f.endsWith('.js'))) {
    new vm.Script(read(file), { filename: file });
  }
  assert.match(html, /script-src 'self'/);
  assert.match(html, /connect-src 'self'/);
  assert.match(html, /form-action 'none'/);
});

test('Pages can still inject its experimental path guard and scope both cache reads', () => {
  const code = read('sw.js');
  const workflow = read('.github/workflows/deploy.yml');
  const markers = ["self.addEventListener('fetch',event=>{", 'await caches.match(event.request)', "await caches.match('./index.html')"];
  for (const marker of markers) {
    assert.ok(workflow.includes(marker));
    assert.equal(code.split(marker).length, 2, 'Incorrect number of deployment markers for ' + marker);
  }
  const assembled = code.replace(markers[0], markers[0] + 'if (new URL(event.request.url).pathname.startsWith("/ut-visualizer/experimental/")) return;')
    .replace(markers[1], 'await (await caches.open(CACHE)).match(event.request)')
    .replace(markers[2], "await (await caches.open(CACHE)).match('./index.html')");
  new vm.Script(assembled, { filename: 'assembled-sw.js' });
});
