import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { connect, transfer } from '../scripts/transfer.mjs';
import { onRequest } from '../functions/api/workspace.js';
import { openLocalDatabase } from '../server/sqlite.mjs';

function local(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'hub-test-')));
  const previous = process.env.HUB_HOME;
  process.env.HUB_HOME = home;
  const key = randomBytes(32).toString('hex');
  writeFileSync(join(home, 'key'), key, { mode: 0o600 });
  const env = {
    HUB_KEY_HASH: createHash('sha256').update(key).digest('hex'),
    DB: openLocalDatabase(':memory:'),
  };
  t.after(() => {
    env.DB.close();
    if (previous === undefined) delete process.env.HUB_HOME;
    else process.env.HUB_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });
  return { home, env };
}

test('idempotent local import, conflict abort, verified snapshot and fresh-database restore', async (t) => {
  const { home, env } = local(t);
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:4763/api/workspace');
    assert.equal(options.redirect, 'error');
    if (options.method === 'POST') writes.push(JSON.parse(options.body));
    return onRequest({ request: new Request(url, options), env });
  });
  const batch = {
    contacts: [{ id: 'p1', name: 'Demo' }],
    companies: [{ id: 'c1', name: null }],
    affiliations: [{ id: 'a1', contactId: 'p1', companyId: 'c1' }],
  };
  const write = (contents) =>
    writeFileSync(join(home, 'batch.json'), JSON.stringify(contents), { mode: 0o600 });
  write(batch);
  assert.equal((await transfer(['check'])).missing, 3);
  assert.equal((await transfer(['import'])).added, 3);
  assert.equal((await transfer(['import', '--file', '.private/batch.json'])).added, 0);
  assert.equal((await transfer(['check'])).identical, 3);
  write({ contacts: [{ id: 'p1', name: 'Changed' }, { id: 'extra' }] });
  assert.equal((await transfer(['check'])).conflicts, 1);
  await assert.rejects(transfer(['import']), /中止/);
  assert.equal(writes.length, 1);
  const backup = await transfer(['backup']);
  assert.equal(backup.restoreVerified, true);
  assert.equal(backup.counts.contacts, 1);
  assert.match(backup.backup, /-local\.backup\.json$/);
  const file = join(home, backup.backup);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).data.contacts, batch.contacts);
  env.DB.close();
  env.DB = openLocalDatabase(':memory:');
  assert.equal((await transfer(['import', '--file', file])).added, 3);
  assert.equal((await transfer(['check', '--file', backup.backup])).identical, 3);
  await assert.rejects(transfer(['import', '--file', '../outside.json']), /目录/);
  symlinkSync(file, join(home, 'symlink.json'));
  await assert.rejects(transfer(['check', '--file', 'symlink.json']), /链接/);
  await assert.rejects(transfer(['check', '--production']), /禁止/);
});

test('production preflight must complete before secrets can reach the fixed destination', async (t) => {
  const { home, env } = local(t);
  const calls = [];
  let reject = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.startsWith('https://hub.3hk.xyz/api/'));
    assert.equal(options.redirect, 'error');
    calls.push(url);
    if (!options.headers?.Authorization) {
      return new Response('{}', { status: reject && url.endsWith('/export') ? 200 : 401 });
    }
    assert.deepEqual(
      calls.slice(0, 3).map((u) => new URL(u).pathname),
      ['/api/workspace', '/api/export', '/api/reports'],
    );
    assert.equal(calls.length, 4);
    return onRequest({ request: new Request(url, options), env });
  });
  await assert.rejects(connect(home, 'production'), /匿名访问/);
  assert.equal(calls.length, 2);
  calls.length = 0;
  reject = false;
  const api = await connect(home, 'production');
  assert.equal((await api()).revision, 0);
});
