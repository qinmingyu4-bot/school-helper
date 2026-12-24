// Run with node previews/classroom/preview.cjs from the StudyBridge checkout.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const types = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript',
  svg: 'image/svg+xml', woff2: 'font/woff2', m4a: 'audio/mp4' };
const files = new Map([['/', 'index.html']]);
for (const name of ['classroom.js', 'classroom.css', 'lecture.m4a']) files.set('/'+name, name);
for (const name of ['appearance.css', 'typography.css', 'display-modes.css',
  'brand/book-bridge-monochrome.svg', 'fonts/inter-variable-4.1.woff2',
  'fonts/noto-sans-sc-gb2312-v2.004.woff2']) files.set('/'+name, '../../public/'+name);
http.createServer((req, res) => {
  const name = files.get(req.url.split('?')[0]);
  if (!name) return res.writeHead(404).end();
  const file = path.join(__dirname,name);
  const size = fs.statSync(file).size;
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  const start = range ? Number(range[1]) : 0;
  const end = range?.[2] ? Math.min(size-1,Number(range[2])) : size-1;
  if (start>end) return res.writeHead(416, {'Content-Range':'bytes */'+size}).end();
  if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  res.writeHead(range ? 206 : 200, {'Accept-Ranges':'bytes','Cache-Control':'no-store',
    'Content-Type':types[name.split('.').pop()], 'Content-Length':end-start+1});
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file,{start,end}).pipe(res);
}).listen(Number(process.env.PORT || 4390), '127.0.0.1');
