// Tiny static server for the browser version, for people with Node but no Python: node serve.js [port]
const http = require('http'), fs = require('fs'), path = require('path');
const port = +process.argv[2] || 5177, root = __dirname;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
http.createServer((req, res) => {
  let file;
  try { file = path.normalize(path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname))); } catch (e) { res.writeHead(400).end(); return; }
  if (file.endsWith(path.sep)) file = path.join(file, 'index.html');
  const type = types[path.extname(file)];
  if (!file.startsWith(root + path.sep) || !type) { res.writeHead(404).end('Not found'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(data);
  });
}).on('error', (e) => { console.log(e.code === 'EADDRINUSE' ? `Port ${port} is busy: Far Out is probably already running.` : e.message); })
  .listen(port, '127.0.0.1', () => console.log(`Far Out is at http://localhost:${port}  (close this window to stop it)`));
