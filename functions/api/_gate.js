// Cloudflare Pages and the loopback service share the same boundary.
// A header containing an email address is never proof of identity.
import { sessionActor, sessionToken } from './_sessions.js';
export const verified = Symbol('authenticated workspace');

export function reply(payload, status = 200) {
  return Response.json(payload, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

export function sameOrigin(request) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  return (
    (!origin || origin === new URL(request.url).origin) &&
    (!site || site === 'same-origin' || site === 'none')
  );
}

function base64URL(text) {
  if (!/^[a-zA-Z0-9_-]+$/.test(text)) throw new Error('Malformed JWT');
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

const decode = (value) => JSON.parse(new TextDecoder().decode(base64URL(value)));
let keyCache;
async function accessKeys(issuer) {
  if (keyCache?.issuer === issuer && Date.now() < keyCache.expires) return keyCache.keys;
  const response = await fetch(issuer + '/cdn-cgi/access/certs', {
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
  });
  if (!response.ok) return [];
  const { keys } = await response.json();
  if (!Array.isArray(keys)) return [];
  keyCache = { issuer, keys, expires: Date.now() + 300_000 };
  return keys;
}

async function accessOwner(request, env) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  const domain = String(env.ACCESS_TEAM_DOMAIN || '')
    .trim()
    .replace(/^https:\/\//, '')
    .replace(/\/$/, '');
  const emails = String(env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (
    !token ||
    token.length > 16384 ||
    !emails.length ||
    !env.ACCESS_AUD ||
    !/^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(domain)
  )
    return null;

  const issuer = 'https://' + domain;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const { alg, kid } = decode(parts[0]);
  const claims = decode(parts[1]);
  const now = Math.floor(Date.now() / 1000);
  const email = String(claims.email || '').toLowerCase();
  if (
    alg !== 'RS256' ||
    !kid ||
    claims.iss !== issuer ||
    ![claims.aud].flat().includes(env.ACCESS_AUD) ||
    !emails.includes(email) ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= now ||
    ['nbf', 'iat'].some((k) => k in claims && (!Number.isFinite(claims[k]) || claims[k] > now + 30))
  )
    return null;

  const jwk = (await accessKeys(issuer)).find((k) => k.kid === kid && k.kty === 'RSA');
  if (!jwk) return null;
  const algo = 'RSASSA-PKCS1-v1_5';
  const key = await crypto.subtle.importKey('jwk', jwk, { name: algo, hash: 'SHA-256' }, false, ['verify']);
  const content = new TextEncoder().encode(parts[0] + '.' + parts[1]);
  return (await crypto.subtle.verify(algo, key, base64URL(parts[2]), content)) ? email : null;
}

export async function authenticate(request, env) {
  // Explicit credentials never fall back to an ambient Access identity.
  if (request.headers.has('authorization')) {
    const session = sessionToken(request);
    if (session) {
      try {
        return await sessionActor(env.DB, session);
      } catch {
        return null;
      }
    }
    return ownerKey(request, env);
  }
  try {
    return await accessOwner(request, env);
  } catch {
    return null;
  }
}

export async function ownerKey(request, env) {
  const digest = String(env.HUB_KEY_HASH || '').trim();
  const token = /^Bearer ([!-~]{32,512})$/i.exec(request.headers.get('authorization') || '')?.[1];
  if (token && /^[a-f0-9]{64}$/i.test(digest)) {
    const actual = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
    let diff = 0;
    for (let i = 0; i < 32; i++) diff |= actual[i] ^ parseInt(digest.slice(i * 2, i * 2 + 2), 16);
    if (diff === 0) return 'workspace-owner';
  }
  return null;
}

export function authRequired() {
  return reply({ error: '请先验证工作空间身份' }, 401);
}

export async function readBody(request, limit) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new InputError('仅支持 JSON 请求', 415);
  }
  if (Number(request.headers.get('content-length')) > limit) throw new InputError('数据过大', 413);
  const reader = request.body?.getReader();
  if (!reader) throw new InputError('缺少请求内容');
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new InputError('数据过大', 413);
    }
    chunks.push(value);
  }
  try {
    const body = JSON.parse(await new Blob(chunks).text());
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    /* Never echo input or parsing errors. */
  }
  throw new InputError('请求需要有效的 JSON 对象');
}

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function respondError(error) {
  if (error instanceof InputError) return reply({ error: error.message }, error.status);
  return reply({ error: '工作空间暂时不可用，请稍后重试' }, 503);
}
