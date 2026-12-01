// Zero-dependency static server for development (and for the deploy end-to-end test).
//  - serves this folder; any path without a file extension falls back to index.html (deep links such as /r/SLR-BN-2026-AB12CD34)
//  - proxies /api and /health to the API, so the browser needs no CORS setup
//  - if API_URL is set, serves a /config.js that points the browser straight at it
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configSource } from './build-config.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 5173;
const PROXY = new URL(process.env.API_PROXY || 'http://127.0.0.1:4000');
const API_URL = process.env.API_URL || '';
const HIDDEN = new Set(['dev-server.mjs', 'package.json', 'vercel.json', 'build-config.mjs', '.env.example', '.vercelignore']);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
};

export function resolveFile(urlPath) {
  const rel = normalize(decodeURIComponent(urlPath)).replace(/^([/\\])+/, '');
  const abs = resolve(ROOT, rel);
  if (abs !== ROOT.replace(/[/\\]$/, '') && !abs.startsWith(ROOT)) return null; // path traversal
  if (rel.split(sep).some((p) => p.startsWith('.') || p === 'node_modules' || p === 'test') || HIDDEN.has(rel)) return null;
  return abs;
}

function proxy(req, res) {
  const lib = PROXY.protocol === 'https:' ? httpsRequest : httpRequest;
  const up = lib({ hostname: PROXY.hostname, port: PROXY.port, path: req.url, method: req.method, headers: { ...req.headers, host: PROXY.host } }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on('error', () => { res.writeHead(502, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: `Cannot reach the API at ${PROXY.origin}. Is it running?` })); });
  req.pipe(up);
}

export const server = createServer((req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost');
  if (pathname.startsWith('/api/') || pathname === '/health') return proxy(req, res);
  if (pathname === '/config.js' && API_URL) { res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' }); return res.end(configSource(API_URL)); }

  let file = resolveFile(pathname);
  if (file === null) { res.writeHead(404); return res.end('Not found'); }
  const isFile = existsSync(file) && statSync(file).isFile();
  if (!isFile) {
    if (extname(pathname)) { res.writeHead(404); return res.end('Not found'); } // a missing asset is a 404, not the app
    file = join(ROOT, 'index.html');
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  createReadStream(file).pipe(res);
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => console.log(`SLIRMS web on http://localhost:${PORT}  (API proxied to ${PROXY.origin})`));
}
