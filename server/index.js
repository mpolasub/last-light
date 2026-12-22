import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachRooms } from './rooms.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const modules = path.join(root, 'node_modules');

// ---- files ----

// URL prefix -> folder. Only these folders are reachable.
const MOUNTS = [
  ['/shared/', path.join(root, 'shared')],
  ['/vendor/three/', path.join(modules, 'three/build')],
  ['/vendor/vision/', path.join(modules, '@mediapipe/tasks-vision')],
  ['/vendor/fonts/', path.join(modules, '@fontsource-variable')],
  ['/', path.join(root, 'public')],
];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.svg': 'image/svg+xml',
};
const COMPRESS = new Set(['.html', '.css', '.js', '.mjs', '.wasm', '.svg']);
const gzipAsync = promisify(gzip);
// Written by scripts/compress.js; ignored if the file has changed since.
async function readyMade(file, info) {
  const gz = path.join(root, '.gz', `${path.relative(root, file)}.gz`);
  const made = await stat(gz).catch(() => null);
  return made && made.mtimeMs >= info.mtimeMs ? readFile(gz) : null;
}
const zipped = new Map(); // file -> { mtime, body }; the vision engine is 13 MB raw

const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
    let url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/healthz') return void res.end('ok');
    if (url === '/') url = '/index.html';
    const [prefix, dir] = MOUNTS.find(([p]) => url.startsWith(p));
    const file = path.join(dir, url.slice(prefix.length));
    const ext = path.extname(file);
    if (!file.startsWith(dir + path.sep) || !TYPES[ext]) return void res.writeHead(404).end('Not found');
    const info = await stat(file);
    const etag = `"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
    const headers = {
      'Content-Type': TYPES[ext],
      'X-Content-Type-Options': 'nosniff',
      ETag: etag,
      Vary: 'Accept-Encoding',
      'Cache-Control': prefix.startsWith('/vendor/') ? 'public, max-age=86400' : 'no-cache',
    };
    if (req.headers['if-none-match'] === etag) return void res.writeHead(304, headers).end();
    if (COMPRESS.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
      let hit = zipped.get(file);
      if (hit?.mtime !== info.mtimeMs) {
        hit = { mtime: info.mtimeMs, body: await readyMade(file, info) ?? await gzipAsync(await readFile(file)) };
        zipped.set(file, hit);
      }
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': hit.body.length });
      return void res.end(req.method === 'HEAD' ? undefined : hit.body);
    }
    res.writeHead(200, { ...headers, 'Content-Length': info.size });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch (err) {
    const missing = err.code === 'ENOENT' || err instanceof URIError;
    if (!missing) console.error(err);
    if (!res.headersSent) res.writeHead(missing ? 404 : 500);
    res.end();
  }
});

attachRooms(server);

const port = Number(process.env.PORT) || 3000;
server.listen(port, () => console.log(`Last Light is running at http://localhost:${port}`));
