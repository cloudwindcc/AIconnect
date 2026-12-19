import { scrypt, timingSafeEqual } from 'node:crypto';
import { authenticate, authRequired, InputError, ownerKey, readBody, reply, respondError, sameOrigin } from './_gate.js';
import { hash, issueSession, randomSecret, sessionToken } from './_sessions.js';

function normalize(value) {
  const valueText = typeof value === 'string' ? value.trim().normalize('NFKC') : '';
  if (valueText.includes('@')) {
    const email = valueText.toLowerCase();
    if (email.length <= 254 && /^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email)
        && !email.startsWith('.') && !email.includes('..') && !email.includes('.@')) return email;
  } else {
    let phone = valueText.replace(/[\s()\-]/g, '').replace(/^00/, '+');
    if (/^1[3-9]\d{9}$/.test(phone)) phone = '+86' + phone;
    if (/^\d{8}$/.test(phone)) phone = '+852' + phone;
    if (/^(?:861[3-9]\d{9}|852\d{8})$/.test(phone)) phone = '+' + phone;
    if (/^\+[1-9]\d{7,14}$/.test(phone)) return phone;
  }
  throw new InputError('请核对邮箱或手机号。内地填 11 位，香港填 8 位，均无需加区号。其他地区请加国际区号。');
}

function passwordFrom(body) {
  const password = body.password;
  if (typeof password !== 'string' || Array.from(password.trim()).length < 15 || password.length > 256)
    throw new InputError('请使用至少 15 个字符的密码或长短语，最长 256 个字符。');
  return password;
}

// The version pins the parameters for existing hashes when costs change.
async function derive(password, salt = randomSecret(16)) {
  const bytes = await new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 16384, r: 8, p: 5 }, (err, key) => err ? reject(err) : resolve(key));
  });
  return 's1$' + salt + '$' + bytes.toString('hex');
}

async function matches(password, stored) {
  const digest = await derive(password, stored?.split('$')[1]);
  const encoder = new TextEncoder();
  return !!stored && stored.length === digest.length &&
    timingSafeEqual(encoder.encode(digest), encoder.encode(stored));
}

async function throttle(db, request, identifier) {
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const networkKey = await hash('ip:' + ip);
  const loginKey = await hash('login:' + identifier);
  const count = (bucket) => db.prepare(`
    INSERT INTO hub_auth_attempts (bucket, attempts, expires) VALUES (?,1,unixepoch()+900)
    ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts
  `).bind(bucket);
  const [, , network, identity] = await db.batch([
    db.prepare('DELETE FROM hub_auth_attempts WHERE expires<=unixepoch()'),
    db.prepare('DELETE FROM hub_account_sessions WHERE expires<=unixepoch()'),
    count(networkKey),
    count(loginKey),
  ]);
  if (network.results[0].attempts > 80 || identity.results[0].attempts > 12)
    throw new InputError('尝试次数过多，请在 15 分钟后再试。', 429);
  // Do not charge successful activations against members sharing an office IP.
  return () => db.prepare(
    'UPDATE hub_auth_attempts SET attempts=attempts-1 WHERE bucket IN (?,?) AND attempts>0'
  ).bind(networkKey, loginKey).run();
}

const invalidCode = () => new InputError('账号或邀请码不正确，或邀请已失效。', 401);

async function invite(db, identifier) {
  const code = randomSecret(16);
  const row = await db.prepare(`
    INSERT INTO hub_accounts (id,identifier,invite_hash,invite_expires) VALUES (?,?,?,unixepoch()+86400)
    ON CONFLICT(identifier) DO UPDATE SET invite_hash=excluded.invite_hash,invite_expires=excluded.invite_expires
    WHERE password_hash IS NULL AND owner=0 RETURNING invite_expires
  `).bind(crypto.randomUUID(), identifier, await hash(code)).first();
  if (!row) throw new InputError('账号已开通，不能重复邀请。', 409);
  return reply({ identifier, code, expires: row.invite_expires });
}

async function activate(db, identifier, code, password) {
  const digest = await hash(typeof code === 'string' ? code.trim() : '');
  const params = [identifier, digest];
  const where = 'identifier=? AND owner=0 AND password_hash IS NULL AND invite_hash=? AND invite_expires>unixepoch()';
  if (!await db.prepare('SELECT id FROM hub_accounts WHERE ' + where).bind(...params).first())
    throw invalidCode();
  // Compare again atomically so reissuing or redeeming a code wins any race.
  const row = await db.prepare(`
    UPDATE hub_accounts SET password_hash=?,invite_hash=NULL,invite_expires=NULL
    WHERE ${where} RETURNING id,identifier,password_hash,owner
  `).bind(await derive(password), ...params).first();
  if (!row) throw invalidCode();
  return row;
}

// Only the existing raw workspace key may bind or reset the original space.
// Never promote an invited account or assign the first signup to the owner.
async function bindOwner(db, identifier, password) {
  const credential = await derive(password);
  const [result] = await db.batch([
    db.prepare(`
      INSERT INTO hub_accounts(id,identifier,owner,password_hash) VALUES (?,?,1,?)
      ON CONFLICT(identifier) DO UPDATE SET password_hash=excluded.password_hash WHERE owner=1
      ON CONFLICT DO NOTHING RETURNING id
    `).bind(crypto.randomUUID(), identifier, credential),
    db.prepare(`
      DELETE FROM hub_account_sessions WHERE account_id IN
      (SELECT id FROM hub_accounts WHERE owner=1 AND identifier=? AND password_hash=?)
    `).bind(identifier, credential),
  ]);
  if (!result.results.length)
    throw new InputError('该账号已被占用，或原空间已绑定其他账号。请核对原绑定账号。', 409);
  return reply({ identifier });
}

export async function onRequest({ request, env }) {
  if (!sameOrigin(request)) return reply({ error: '不接受跨站请求' }, 403);
  if (request.method !== 'POST') return reply({ error: '仅支持 POST' }, 405);
  try {
    const db = env.DB;
    const body = await readBody(request, 4096);
    const { action } = body;
    if (action === 'status') {
      if (!sessionToken(request) || !await authenticate(request, env)) return authRequired();
      return reply({ ok: true });
    }
    if (action === 'logout') {
      const token = sessionToken(request);
      if (token) await db.prepare('DELETE FROM hub_account_sessions WHERE token_hash=?').bind(await hash(token)).run();
      return reply({ ok: true });
    }
    if (action === 'bind-owner') {
      if (!await ownerKey(request, env)) return authRequired();
      return await bindOwner(db, normalize(body.identifier), passwordFrom(body));
    }
    if (action === 'invite') {
      if (await authenticate(request, env) !== 'workspace-owner') return reply({ error: '仅空间所有者可邀请' }, 403);
      return await invite(db, normalize(body.identifier));
    }
    if (!['activate','login'].includes(action)) throw new InputError('不支持的账号操作');
    const identifier = normalize(body.identifier);
    const release = await throttle(db, request, identifier);
    const password = passwordFrom(body);
    let account;
    if (action === 'activate') account = await activate(db, identifier, body.code, password);
    else {
      account = await db.prepare('SELECT id,identifier,password_hash,owner FROM hub_accounts WHERE identifier=?')
        .bind(identifier).first();
      if (!await matches(password, account?.password_hash)) throw new InputError('账号或密码有误。', 401);
    }
    await release();
    const session = await issueSession(db, account);
    return session ? reply(session) : authRequired();
  } catch (error) {
    return respondError(error);
  }
}
