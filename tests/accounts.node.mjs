import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { openLocalDatabase } from '../server/sqlite.mjs';
import { onRequest } from '../functions/api/account.js';
import { authenticate } from '../functions/api/_gate.js';
import { issueSession } from '../functions/api/_sessions.js';

const origin = 'https://hub.example.test';
const identifier = 'member@example.test';
const owner = 'owner@example.test';
const password = 'a long test passphrase!';
const nextPassword = 'another test passphrase!';
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function fixture(t) {
  const DB = openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const key = randomBytes(32).toString('hex');
  const env = { DB, HUB_KEY_HASH: sha256(key), ADMIN_EMAILS: identifier };
  const headers = (token) => (token ? { authorization: 'Bearer ' + token } : {});
  const actor = (token) =>
    authenticate(new Request(origin + '/api/workspace', { headers: headers(token) }), env);
  const send = (body, token, extraHeaders = {}) =>
    onRequest({
      env,
      request: new Request(origin + '/api/account', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', ...headers(token), ...extraHeaders },
        body: JSON.stringify(body),
      }),
    });
  const call = async (body, token, status = 200, extraHeaders) => {
    const response = await send(body, token, extraHeaders);
    assert.equal(response.status, status, body.action);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const result = await response.json();
    if (!response.ok) {
      assert.ok(result.error);
      assert.ok(!result.code && !result.token);
    }
    return result;
  };
  const invite = (id = identifier) => call({ action: 'invite', identifier: id }, key);
  const activate = (code, status = 200) =>
    call({ action: 'activate', identifier, code, password }, undefined, status);
  const login = (id = identifier, pwd = password, status = 200) =>
    call({ action: 'login', identifier: id, password: pwd }, undefined, status);
  return { DB, key, actor, send, call, invite, activate, login };
}

test('accounts normalize email and phone identifiers, reject malformed inputs and require a long password', async (t) => {
  const { DB, key, call, invite, login } = fixture(t);
  assert.equal((await invite('  MEMBER@Example.Test  ')).identifier, identifier);
  const hk = await invite('1234 5678');
  assert.equal(hk.identifier, '+85212345678');
  assert.equal((await invite('138-0000-0000')).identifier, '+8613800000000');
  assert.equal((await invite('00 65 1234 5678')).identifier, '+6512345678');
  for (const id of [null, 'a..b@example.test', '@example.test', '123', 'user:owner', {}]) {
    await call({ action: 'invite', identifier: id }, key, 400);
  }
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM hub_accounts').first()).n, 4);
  const body = { action: 'activate', identifier: '(852) 1234 5678', code: hk.code };
  for (const bad of [' ', 'a'.repeat(14), 'a'.repeat(257), {}]) {
    await call({ ...body, password: bad }, undefined, 400);
  }
  await call({ ...body, password });
  const session = await login('00852 1234-5678');
  assert.equal(session.identifier, hk.identifier);
  assert.equal(session.owner, false);
});

for (const [region, local, international] of [
  ['mainland China', '13800000000', '+8613800000000'],
  ['Hong Kong', '91234567', '+85291234567'],
]) {
  test(`${region} members can be invited, activate and sign back in with only a local number`, async (t) => {
    const { DB, key, actor, call, invite, login } = fixture(t);
    const invitation = await invite(local);
    assert.equal(invitation.identifier, international);
    const activation = { action: 'activate', identifier: local, code: invitation.code, password };
    const session = await call(activation);
    const original = await actor(session.token);
    assert.match(original, /^user:/);
    await call({ action: 'logout' }, session.token);
    assert.equal(await actor(session.token), null);
    for (const phone of [local, international]) {
      const result = await login(phone);
      assert.equal(result.identifier, international);
      assert.equal(result.owner, false);
      assert.equal(await actor(result.token), original);
      await call({ action: 'invite', identifier: phone }, key, 409);
      await call({ ...activation, identifier: phone }, undefined, 401);
    }
    assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM hub_accounts').first()).n, 1);
  });

  test(`${region} local and international numbers bind and reset the same original workspace`, async (t) => {
    const { DB, key, actor, call, login } = fixture(t);
    const binding = { action: 'bind-owner', identifier: local, password };
    const bound = await call(binding, key);
    assert.equal(bound.identifier, international);
    const before = await DB.prepare('SELECT id FROM hub_accounts WHERE owner=1').first();
    const localLogin = await login(local);
    const internationalLogin = await login(international);
    for (const session of [localLogin, internationalLogin]) {
      assert.equal(session.owner, true);
      assert.equal(await actor(session.token), 'workspace-owner');
    }
    await call({ ...binding, identifier: international, password: nextPassword }, key);
    assert.equal(await actor(localLogin.token), null);
    assert.equal(await actor(internationalLogin.token), null);
    assert.equal(await actor((await login(local, nextPassword)).token), 'workspace-owner');
    await call({ action: 'invite', identifier: local }, key, 409);
    const { results } = await DB.prepare('SELECT id FROM hub_accounts').all();
    assert.deepEqual(results, [before]);
  });
}

test('expired, superseded and consumed invitations cannot be used to activate or replace an account', async (t) => {
  const { DB, key, call, invite, activate, login } = fixture(t);
  const first = await invite();
  const row = await DB.prepare('SELECT * FROM hub_accounts').first();
  assert.equal(row.invite_hash, sha256(first.code));
  assert.equal(row.password_hash, null);
  assert.ok(row.invite_expires > Math.floor(Date.now() / 1000));
  await login(identifier, password, 401);
  const second = await invite(identifier.toUpperCase());
  assert.notEqual(second.code, first.code);
  await activate(first.code, 401);
  await DB.prepare('UPDATE hub_accounts SET invite_expires=unixepoch()').run();
  await activate(second.code, 401);
  const third = await invite();
  await call({ action: 'activate', identifier: owner, code: third.code, password }, undefined, 401);
  await activate(third.code);
  await activate(third.code, 401);
  await call({ action: 'invite', identifier }, key, 409);
  const active = await DB.prepare('SELECT * FROM hub_accounts').first();
  assert.equal(active.id, row.id);
  assert.equal(active.invite_hash, null);
  assert.equal(active.invite_expires, null);
  assert.ok(active.password_hash && !active.password_hash.includes(password));
});

test('only one concurrent activation can redeem a code and its password wins', async (t) => {
  const { DB, send, invite, login } = fixture(t);
  const { code } = await invite();
  const passwords = [password, nextPassword];
  const results = await Promise.all(
    passwords.map((pwd) => send({ action: 'activate', identifier, code, password: pwd })),
  );
  const winner = results.findIndex((r) => r.ok);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM hub_account_sessions').first()).n, 1);
  await login(identifier, passwords[1 - winner], 401);
  await login(identifier, passwords[winner]);
});

test('a member cannot promote themselves through owner flags, Access headers or an admin email', async (t) => {
  const { key, actor, call, invite, login } = fixture(t);
  const fake = { 'cf-access-authenticated-user-email': identifier, 'x-3hk-dev-user': identifier };
  const invitation = { action: 'invite', identifier };
  const binding = { action: 'bind-owner', identifier, password };
  await call(invitation, undefined, 403, fake);
  await call(binding, undefined, 401, fake);
  const { code } = await invite();
  const body = { action: 'activate', identifier, password, code, owner: true, actor: 'workspace-owner' };
  const session = await call(body, undefined, 200, fake);
  assert.equal(session.owner, false);
  assert.match(await actor(session.token), /^user:/);
  await call({ ...invitation, identifier: owner }, session.token, 403);
  await call(binding, session.token, 401);
  await call(binding, key, 409);
  const wrong = await login(identifier, nextPassword, 401);
  const absent = await login('unknown@example.test', nextPassword, 401);
  assert.deepEqual(wrong, absent);
  const member = await login(identifier.toUpperCase());
  assert.equal(await actor(member.token), await actor(session.token));
});

test('only the raw owner key can bind or reset the original space, revoking all previous owner sessions', async (t) => {
  const { DB, key, actor, call, invite, activate, login } = fixture(t);
  const body = { action: 'bind-owner', identifier: owner, password };
  const pending = await invite();
  await call({ ...body, identifier }, key, 409);
  const member = await activate(pending.code);
  await call(body, key);
  const first = await login(owner);
  const second = await login(owner);
  assert.equal(first.owner, true);
  assert.equal(await actor(first.token), 'workspace-owner');
  const previous = await DB.prepare('SELECT * FROM hub_accounts WHERE owner=1').first();
  const reset = { ...body, password: nextPassword };
  await call(reset, first.token, 401);
  await call({ ...body, identifier: 'other@example.test' }, key, 409);
  await call({ action: 'invite', identifier: owner }, key, 409);
  assert.equal(await actor(second.token), 'workspace-owner');
  await call({ ...reset, identifier: owner.toUpperCase() }, key);
  assert.equal(await actor(first.token), null);
  assert.equal(await actor(second.token), null);
  // A login that read the old hash before the reset must not mint a session afterwards.
  assert.equal(await issueSession(DB, previous), null);
  assert.match(await actor(member.token), /^user:/);
  await login(owner, password, 401);
  assert.equal(await actor((await login(owner, nextPassword)).token), 'workspace-owner');
  assert.equal(await actor(key), 'workspace-owner');
  assert.equal((await DB.prepare('SELECT id FROM hub_accounts WHERE owner=1').first()).id, previous.id);
});

test('session tokens are stored only as digests, expire independently and cannot be reused after logout', async (t) => {
  const { DB, actor, call, invite, activate, login } = fixture(t);
  const first = await activate((await invite()).code);
  await call({ action: 'status' }, first.token);
  await call({ action: 'status' }, undefined, 401);
  assert.equal((await DB.prepare('SELECT SUM(attempts) AS n FROM hub_auth_attempts').first()).n, 0);
  const row = await DB.prepare('SELECT * FROM hub_account_sessions').first();
  assert.equal(row.token_hash, sha256(first.token));
  assert.equal(row.expires, first.expires);
  assert.equal(await actor('hub1_' + '0'.repeat(64)), null);
  const second = await login();
  assert.notEqual(first.token, second.token);
  await DB.prepare('UPDATE hub_account_sessions SET expires=unixepoch() WHERE token_hash=?')
    .bind(row.token_hash)
    .run();
  assert.equal(await actor(first.token), null);
  assert.match(await actor(second.token), /^user:/);
  await call({ action: 'logout' }, second.token, 403, { origin: 'https://other.example.test' });
  assert.match(await actor(second.token), /^user:/);
  await call({ action: 'logout' }, second.token);
  assert.equal(await actor(second.token), null);
  await call({ action: 'status' }, second.token, 401);
});

test('rate limits apply across IPs per normalized identifier and across identifiers per IP', async (t) => {
  const { DB, call } = fixture(t);
  const invalid = { action: 'activate', identifier, password, code: 'invalid' };
  for (let i = 0; i < 12; i++) {
    await call(invalid, undefined, 401, { 'cf-connecting-ip': '192.0.2.' + i });
  }
  await call({ ...invalid, identifier: identifier.toUpperCase() }, undefined, 429);
  const ip = { 'cf-connecting-ip': '192.0.2.100' };
  for (let i = 0; i < 80; i++) {
    await call({ ...invalid, identifier: 'other-' + i + '@example.test' }, undefined, 401, ip);
  }
  await call({ ...invalid, identifier: owner }, undefined, 429, ip);
  await DB.prepare('UPDATE hub_auth_attempts SET expires=unixepoch()').run();
  await call(invalid, undefined, 401, ip);
});

test('cross-site requests, oversized payloads and unsupported operations cannot create an account', async (t) => {
  const { DB, key, call } = fixture(t);
  const body = { action: 'bind-owner', identifier: owner, password };
  await call(body, key, 403, { origin: 'https://other.example.test' });
  await call(body, key, 403, { 'sec-fetch-site': 'cross-site' });
  await call(body, key, 415, { 'content-type': 'text/plain' });
  await call({ ...body, extra: 'x'.repeat(4096) }, key, 413);
  await call({ ...body, action: 'register' }, key, 400);
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM hub_accounts').first()).n, 0);
});
