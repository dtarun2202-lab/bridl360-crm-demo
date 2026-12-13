/**
 * Local server for the CRM front end. No dependencies.
 *
 *   node dev-server.mjs            # http://localhost:5180
 *
 * - Serves this folder.
 * - Forwards /v1/* and /health to the API (API_URL, default http://127.0.0.1:4000),
 *   so the app and API share one origin. That keeps the refresh cookie
 *   SameSite=Strict and needs no CORS, the same layout as production
 *   (nginx serving the app and proxying /v1).
 * - /config.js hands the page the public website-form key from the API's .env,
 *   used by "Simulate website enquiry". It identifies the form; it is not a secret.
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const ROOT = import.meta.dirname;
const PORT = Number(process.env.PORT ?? 5180);
const API = new URL(process.env.API_URL ?? 'http://127.0.0.1:4000');

function siteKey() {
  const envFile = path.join(ROOT, '../bridl360-crm-api/.env');
  if (!existsSync(envFile)) return '';
  const m = readFileSync(envFile, 'utf8').match(/^WEBSITE_FORM_KEY=(.*)$/m);
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };

function proxy(req, res) {
  const headers = { ...req.headers, host: API.host };
  const up = http.request({ hostname: API.hostname, port: API.port, method: req.method, path: req.url, headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ statusCode: 502, message: 'The CRM API is not running. Start it with `npm run dev` in bridl360-crm-api.' }));
  });
  req.pipe(up);
}

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/config.js') {
    res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' });
    return res.end(`window.B360 = ${JSON.stringify({ siteKey: siteKey() })};\n`);
  }
  const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const file = path.normalize(path.join(ROOT, rel));
  // Only files inside this folder; never the server script or the icon generator.
  if (!file.startsWith(ROOT + path.sep) || file === path.join(ROOT, 'dev-server.mjs') || file.startsWith(path.join(ROOT, 'scripts') + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('Not found');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  createReadStream(file).pipe(res);
}

http
  .createServer((req, res) => (req.url.startsWith('/v1/') || req.url === '/health' ? proxy(req, res) : serveStatic(req, res)))
  .listen(PORT, '127.0.0.1', () => console.log(`Bridl360 CRM on http://localhost:${PORT} (API ${API.origin})`));
