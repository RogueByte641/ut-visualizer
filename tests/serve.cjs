'use strict';

// Disposable loopback-only test server. No submitted form data or file writes.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json'
};

async function serve(root = path.resolve(__dirname, '..')) {
  const prefix = '/ut-visualizer/';
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let sub = url.pathname.slice(prefix.length);
    if (sub === 'experimental') {
      res.writeHead(301, { Location: prefix + 'experimental/' }).end();
      return;
    }
    if (sub.endsWith('/') || !sub) sub += 'index.html';
    const file = path.resolve(root, sub);
    if (req.method !== 'GET' || !url.pathname.startsWith(prefix) ||
        !file.startsWith(root + path.sep) || !/^(experimental\/)?(index\.html|manifest\.webmanifest|sw\.js|icon-\d+\.png|(assets|js|css)\/[\w.-]+)$/.test(sub)) {
      res.writeHead(404).end();
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': types[path.extname(file)], 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return {
    url: 'http://127.0.0.1:' + server.address().port + prefix,
    close: () => { server.closeAllConnections(); server.close(); }
  };
}
module.exports = serve;
