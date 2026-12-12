import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from '../server/local.mjs';
import { openLocalDatabase } from '../server/sqlite.mjs';
import { onRequest as gate } from '../functions/api/_middleware.js';
import { onRequest as workspace } from '../functions/api/workspace.js';
import { authenticate } from '../functions/api/_gate.js';

const key = randomBytes(32).toString('hex');
const env = { HUB_KEY_HASH: createHash('sha256').update(key).digest('hex') };
const headers = { authorization: 'Bearer ' + key, 'content-type': 'application/json' };
const url = 'https://app.example/api/workspace';
const post = (revision, changes) =>
  new Request(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ revision, changes }),
  });
const sample = [
  { table: 'needs', record: { id: 'n1', ownerId: 'c1', name: 'Test' } },
  { table: 'affiliations', record: { id: 'a1', contactId: 'p1', companyId: 'c1' } },
  { table: 'contacts', record: { id: 'p1', name: 'Test' } },
  { table: 'companies', record: { id: 'c1', name: null, revenue: null } },
];

test('middleware locks every old data API and denies non-verified identities', async () => {
  for (const path of [
    'export',
    'import',
    'reports',
    'companies',
    'companies/1',
    '_shared',
    'session',
    'register',
    'config',
    'analyze-opportunities',
    'scan-business-card',
    'workspace',
  ]) {
    const request = new Request('https://example.test/api/' + path, {
      headers: {
        'Cf-Access-Authenticated-User-Email': 'owner@example.test',
        'X-3HK-Dev-User': 'owner@example.test',
        'Cf-Access-Jwt-Assertion': 'invalid',
      },
    });
    const res = await gate({
      request,
      env: { ADMIN_EMAILS: 'owner@example.test', DEV_ADMIN: 'true' },
      data: {},
      next: () => assert.fail('handler was reached'),
    });
    assert.equal(res.status, 401, path);
    assert.match(res.headers.get('cache-control'), /no-store/);
  }
  assert.equal((await workspace({ request: new Request(url), env })).status, 401);
  assert.equal(
    (
      await workspace({
        request: new Request(url, { headers: { ...headers, origin: 'https://other.example' } }),
        env,
      })
    ).status,
    403,
  );
});

test('Access accepts only a signed, unexpired token for the configured application and owner', async (t) => {
  const config = {
    ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com',
    ACCESS_AUD: 'test-app',
    ADMIN_EMAILS: 'user@example.test',
  };
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ keys: [{ ...jwk, kid: 'test-key' }] }));
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  async function sign(fields) {
    const unsigned =
      b64({ alg: 'RS256', kid: 'test-key' }) +
      '.' +
      b64({
        iss: config.ACCESS_TEAM_DOMAIN,
        aud: ['test-app'],
        email: config.ADMIN_EMAILS,
        exp: Date.now() / 1000 + 600,
        ...fields,
      });
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, Buffer.from(unsigned));
    return unsigned + '.' + Buffer.from(signature).toString('base64url');
  }
  const check = (token) =>
    authenticate(new Request(url, { headers: { 'Cf-Access-Jwt-Assertion': token } }), config);
  assert.equal(await check(await sign({})), config.ADMIN_EMAILS);
  for (const fields of [
    { exp: 1000 },
    { aud: ['other'] },
    { email: 'other@example.test' },
    { iss: 'https://other.example' },
  ]) {
    assert.equal(await check(await sign(fields)), null);
  }
  assert.equal(await check((await sign({})) + 'XX'), null);
});

test('workspace validates links, keeps blanks, rejects stale writes, and rolls back partial batches', async (t) => {
  const DB = openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const request = (req) => workspace({ request: req, env: { ...env, DB } });
  const read = () => request(new Request(url, { headers })).then((res) => res.json());
  const empty = await read();
  assert.equal(empty.revision, 0);
  assert.deepEqual(empty.data.companies, []);
  const first = await request(post(0, sample));
  assert.equal(first.status, 200);
  const saved = await first.json();
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.data.companies, [sample[3].record]);
  assert.equal((await request(post(0, sample))).status, 409);
  assert.equal(
    (await request(post(1, [{ table: 'needs', record: { id: 'n2', ownerId: 'missing' } }]))).status,
    400,
  );
  assert.equal((await request(post(1, [{ table: '__proto__', record: { id: 'x' } }]))).status, 400);
  assert.equal((await request(post(1, [sample[0], sample[0]]))).status, 400);
  assert.deepEqual(await read(), saved);
  const again = await request(post(1, sample));
  assert.equal(again.status, 200);
  assert.deepEqual((await read()).data, saved.data);
  const revision = (await read()).revision;
  const changes = sample.map((row) => ({ ...row, record: { ...row.record, notes: 'new' } }));
  const responses = await Promise.all([request(post(revision, changes)), request(post(revision, changes))]);
  assert.deepEqual(responses.map((x) => x.status).sort(), [200, 409]);
  const current = await read();
  const broken = [
    DB.prepare('DELETE FROM hub_records WHERE id=?').bind('n1'),
    DB.prepare('INSERT INTO hub_revisions (revision, actor) VALUES (?,?)').bind(current.revision, 'test'),
  ];
  await assert.rejects(DB.batch(broken));
  assert.deepEqual(await read(), current);
});

test('loopback service isolates public enquiries, static assets and the private database', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'hub-test-'));
  const dist = join(home, 'dist');
  mkdirSync(dist);
  writeFileSync(join(home, 'key'), key, { mode: 0o600 });
  writeFileSync(join(dist, 'index.html'), '<p>public</p>');
  symlinkSync(join(home, 'key'), join(dist, 'link'));
  const service = createServer({ home, dist });
  t.after(async () => {
    await new Promise((resolve) => service.close(resolve));
    rmSync(home, { recursive: true, force: true });
  });
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + service.address().port;
  const req = (path, options = {}) => fetch(base + path, options);
  assert.equal((await req('/')).status, 200);
  assert.equal((await req('/', { headers: { origin: 'https://other.example' } })).status, 403);
  for (const path of ['/key', '/.private/key', '/link', '/server/local.mjs', '/api/export'])
    assert.equal((await req(path)).status, 404);
  assert.equal((await req('/api/workspace')).status, 401);
  assert.equal(
    (await req('/api/workspace', { headers: { ...headers, origin: 'https://outside.example' } })).status,
    403,
  );
  const body = JSON.stringify({
    name: 'Visitor',
    contact: 'hello@example.test',
    kind: '合作',
    notes: 'A business lead',
    status: 'approved',
    id: 'p1',
  });
  assert.equal((await req('/api/inquiry')).status, 405);
  const inquiry = await req('/api/inquiry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  assert.equal(inquiry.status, 201);
  assert.deepEqual(await inquiry.json(), { ok: true });
  const data = await (await req('/api/workspace', { headers })).json();
  assert.equal(data.data.contacts.length, 0);
  const result = data.data.inquiries[0];
  assert.equal(result.status, '待审核');
  assert.notEqual(result.id, 'p1');
  const edit = JSON.stringify({
    revision: data.revision,
    changes: [{ table: 'inquiries', record: { ...result, status: '已处理' } }],
  });
  assert.equal((await req('/api/workspace', { method: 'POST', headers, body: edit })).status, 200);
  assert.equal((await (await req('/api/workspace', { headers })).json()).data.inquiries[0].status, '已处理');
});

test('billing has one currency per engagement and enforces payment references', async (t) => {
  const DB = openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const send = (revision, rows) => workspace({ request: post(revision, rows), env: { ...env, DB } });
  const deal = { table: 'deals', record: { id: 'd' } };
  const engagement = { table: 'engagements', record: { id: 'e', dealId: 'd', currency: 'HKD', amount: 100 } };
  const payment = {
    table: 'payments',
    record: { id: 'p', engagementId: 'e', currency: 'USD', amount: 80, kind: '回款' },
  };
  assert.equal((await send(0, [payment])).status, 400);
  assert.equal((await send(0, [deal, payment, engagement])).status, 400);
  payment.record.currency = 'HKD';
  assert.equal((await send(0, [deal, payment, engagement])).status, 200);
  engagement.record.currency = 'CNY';
  assert.equal((await send(1, [engagement])).status, 400);
  const cost = { table: 'costs', record: { id: 'cost', engagementId: 'e', amount: 10, kind: '直接成本' } };
  const result = await send(1, [cost]);
  assert.equal((await result.json()).data.costs[0].currency, 'HKD');
});

test('introduction requires both consents, supports withdrawal and keeps the historical receipt', async (t) => {
  const DB = openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const send = (revision, rows) => workspace({ request: post(revision, rows), env: { ...env, DB } });
  const intro = {
    table: 'introductions',
    record: {
      id: 'intro',
      fromId: 'p1',
      toId: 'c1',
      status: '已引荐',
      scope: '公司名称',
      left: '同意',
      right: '待确认',
      expires: '2099-12-31',
    },
  };
  assert.equal((await send(0, [...sample, intro])).status, 400);
  intro.record.right = '同意';
  intro.record.expires = '2000-01-01';
  assert.equal((await send(0, [...sample, intro])).status, 400);
  intro.record.expires = '2099-12-31';
  const first = await send(0, [...sample, intro]);
  const receipt = (await first.json()).data.introductions[0].authorization;
  assert.equal(receipt.right, '同意');
  intro.record.right = '已撤回';
  const update = await send(1, [intro]);
  assert.deepEqual((await update.json()).data.introductions[0].authorization, receipt);
  intro.record.status = '可以安排';
  assert.equal((await send(2, [intro])).status, 400);
});
test('a manual project or contract cannot skip review of a flagged resource', async (t) => {
  const DB = openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const send = (revision, rows) => workspace({ request: post(revision, rows), env: { ...env, DB } });
  const resource = { table: 'resources', record: { id: 'r', restricted: true } };
  const deal = { table: 'deals', record: { id: 'd', resourceId: 'r', stage: '核实资源' } };
  const contract = { table: 'engagements', record: { id: 'e', dealId: 'd', amount: 100, currency: 'USD' } };
  assert.equal((await send(0, [resource, deal])).status, 200);
  assert.equal((await send(1, [contract])).status, 400);
  deal.record.stage = '已报价';
  deal.record.reviewed = true;
  assert.equal((await send(1, [deal])).status, 400);
  deal.record.reviewEvidence = '已确认可交付的服务范围';
  assert.equal((await send(1, [deal, contract])).status, 200);
});
