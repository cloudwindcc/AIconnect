import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { openLocalDatabase } from './sqlite.mjs';
import { onRequest as workspace } from '../functions/api/workspace.js';
import { onRequest as analysis } from '../functions/api/analysis.js';
import { onRequest as inquiry } from '../functions/api/inquiry.js';
import { onRequest as circles } from '../functions/api/circles.js';
import { onRequest as account } from '../functions/api/account.js';
import { onRequest as gate } from '../functions/api/_middleware.js';
import { onRequestPost as scanCard } from '../functions/api/scan-business-card.js';
import { reply, sameOrigin } from '../functions/api/_gate.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

const missing = () => reply({ error: 'Not found' }, 404);
async function asset(dist, path) {
  try {
    const relative = path === '/' ? 'index.html' : decodeURIComponent(path.slice(1));
    if (relative.split('/').some((part) => !part || part.startsWith('.'))) return missing();
    const type = mime[extname(relative)];
    if (!type) return missing();
    const file = await realpath(join(dist, relative));
    if (!file.startsWith(dist + sep)) return missing();
    return new Response(await readFile(file), {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      },
    });
  } catch {
    return missing();
  }
}

async function route(req, port, env, dist) {
  const host = '127.0.0.1:' + port;
  if (req.headers.host !== host || !req.url.startsWith('/') || req.url.startsWith('//')) {
    return reply({ error: 'Invalid host' }, 403);
  }
  const base = 'http://' + host;
  const request = new Request(base + req.url, {
    method: req.method,
    headers: req.headers,
    duplex: 'half',
    body: ['GET', 'HEAD'].includes(req.method) ? null : Readable.toWeb(req),
  });
  const url = new URL(request.url);
  // A bookmark or link can open the empty, locked landing page. All data
  // requests (including navigations to API URLs) remain same-origin only.
  const landing =
    url.pathname === '/' && req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate';
  if (url.origin !== base || (!landing && !sameOrigin(request)))
    return reply({ error: 'Origin rejected' }, 403);
  const path = url.pathname;
  if (!path.startsWith('/api/')) {
    if (!['GET', 'HEAD'].includes(req.method)) return missing();
    return asset(dist, path);
  }
  request.headers.delete('cf-connecting-ip');
  request.headers.delete('x-forwarded-for');
  const context = { env, request, data: {} };
  if (path === '/api/circles') return circles(context);
  if (path === '/api/account') return account(context);
  if (path === '/api/workspace') return workspace(context);
  if (path === '/api/analysis') return analysis(context);
  if (path === '/api/inquiry') return inquiry(context);
  if (path === '/api/scan-business-card' && req.method === 'POST') {
    return gate({ ...context, next: () => scanCard(context) });
  }
  return missing();
}

export function createServer({ home, dist, ai = {} }) {
  const root = realpathSync(dist);
  const keyPath = join(home, 'key');
  if (statSync(keyPath).mode & 0o077 || statSync(home).mode & 0o077) {
    throw new Error('私有目录与密钥仅可由所有者访问，请检查权限。');
  }
  const key = readFileSync(keyPath, 'utf8').trim();
  if (!/^[!-~]{32,512}$/.test(key)) throw new Error('请使用至少 32 位的随机工作空间密钥');
  const db = openLocalDatabase(join(home, 'hub.sqlite'));
  const env = {
    AI: ai.AI,
    DB: db,
    HUB_KEY_HASH: createHash('sha256').update(key).digest('hex'),
    OPENAI_API_KEY: ai.OPENAI_API_KEY,
    OPENAI_MODEL: ai.OPENAI_MODEL,
    OPENAI_VISION_MODEL: ai.OPENAI_VISION_MODEL,
    OPENAI_BASE_URL: ai.OPENAI_BASE_URL,
  };
  const server = http.createServer(async (req, res) => {
    try {
      const response = await route(req, server.address().port, env, root);
      const bytes = Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(bytes);
    } catch {
      res.writeHead(500, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' });
      res.end('{"error":"Request failed"}');
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.umask(0o077);
  const server = createServer({
    home: resolve(process.env.HUB_HOME || join(project, '.private')),
    dist: join(project, 'dist'),
    ai: process.env,
  });
  server.listen(Number(process.env.PORT || 4763), '127.0.0.1', () => {
    console.log('際會 · 3HK · http://127.0.0.1:' + server.address().port + '/');
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
}
