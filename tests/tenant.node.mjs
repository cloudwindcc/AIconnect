import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDatabase } from '../server/sqlite.mjs';
import { verified } from '../functions/api/_gate.js';
import { onRequest as workspace } from '../functions/api/workspace.js';
import { onRequest as analysis } from '../functions/api/analysis.js';

const owner = 'workspace-owner';
const alice = 'user:aaaa1111-1111-4111-8111-111111111111';
const bob = 'user:bbbb2222-2222-4222-8222-222222222222';
const contact = (name, id = 'p1') => ({ table: 'contacts', record: { id, name } });
const imported = (name) => [
  contact(name),
  { table: 'companies', record: { id: 'c1', name: name + '公司' } },
  { table: 'affiliations', record: { id: 'a1', contactId: 'p1', companyId: 'c1', current: true } },
  { table: 'inquiries', record: { id: 'i1', name: name + '咨询' } },
];

function fixture(t) {
  const DB = openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const prompts = [];
  const AI = {
    async run(model, { messages }) {
      prompts.push(messages.at(-1).content);
      return { response: { summary: '有待核实', ideas: [] } };
    },
  };
  const invoke = (actor, body, handler = workspace) => {
    const path = handler === workspace ? 'workspace' : 'analysis';
    const request = new Request('https://example.test/api/' + path + '?user_id=' + bob.slice(5), {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'x-user-id': bob.slice(5) },
      body: body && JSON.stringify({ user_id: bob.slice(5), actor: owner, ...body }),
    });
    return handler({
      request,
      data: { [verified]: actor },
      env: { DB, AI, ADMIN_EMAILS: 'admin@example.test' },
    });
  };
  const read = async (actor) => {
    const result = await invoke(actor);
    assert.equal(result.status, 200);
    return result.json();
  };
  const write = (actor, revision, changes) => invoke(actor, { revision, changes });
  return { DB, prompts, invoke, read, write };
}

test('imports, exports, updates and inquiry records stay in their own space even with identical IDs', async (t) => {
  const { read, write } = fixture(t);
  const original = await write(owner, 0, imported('原业主'));
  assert.equal(original.status, 200);
  const backup = await original.json();
  assert.deepEqual(await read('admin@example.test'), backup);
  for (const actor of [alice, bob]) {
    const empty = await read(actor);
    assert.equal(empty.revision, 0);
    assert.deepEqual(Object.values(empty.data).flat(), []);
    const label = actor === alice ? '甲' : '乙';
    const changes = imported(label);
    changes[0].user_id = bob.slice(5);
    changes[0].record.user_id = bob.slice(5);
    const importedResponse = await write(actor, 0, changes);
    assert.equal(importedResponse.status, 200);
    const snapshot = await importedResponse.json();
    assert.equal(snapshot.revision, 1);
    assert.deepEqual(snapshot, await read(actor));
    for (const { table, record } of changes) assert.deepEqual(snapshot.data[table], [record]);
  }
  const bobBackup = await read(bob);
  assert.equal((await write(alice, 1, [contact('甲更新')])).status, 200);
  assert.equal((await read(alice)).data.contacts[0].name, '甲更新');
  assert.deepEqual(await read(bob), bobBackup);
  assert.deepEqual(await read(owner), backup);
});

test('unrecognized identities and missing personal tables never fall back to the owner database', async (t) => {
  const { DB, invoke, write, read } = fixture(t);
  await write(owner, 0, imported('原业主'));
  for (const actor of [true, 'other@example.test', 'user:', 'user:owner', alice.toUpperCase(), alice + ' ']) {
    assert.equal((await invoke(actor)).status, 403);
    assert.equal((await write(actor, 1, [contact('甲')])).status, 403);
  }
  assert.equal((await invoke(null)).status, 401);
  await DB.prepare('DROP TABLE hub_personal_records').run();
  assert.equal((await invoke(alice)).status, 503);
  assert.equal((await read(owner)).data.contacts[0].name, '原业主');
});

test('references resolve only in this account and invalid batches change nothing', async (t) => {
  const { read, write } = fixture(t);
  await write(bob, 0, imported('乙'));
  await write(owner, 0, [contact('原业主', 'legacy')]);
  for (const link of [
    { table: 'affiliations', record: { id: 'a', contactId: 'own', companyId: 'c1' } },
    { table: 'relationships', record: { id: 'r', fromId: 'own', toId: 'legacy' } },
    { table: 'hub_inquiries', record: { id: 'i1' } },
    { table: 'hub_records', record: { id: 'p1' } },
  ]) {
    const result = await write(alice, 0, [contact('甲', 'own'), link]);
    assert.equal(result.status, 400);
  }
  const empty = await read(alice);
  assert.equal(empty.revision, 0);
  assert.deepEqual(Object.values(empty.data).flat(), []);
});

test('concurrent and stale writes conflict only within a space and failed batches roll back', async (t) => {
  const { DB, read, write } = fixture(t);
  const results = await Promise.all([
    write(alice, 0, [contact('甲')]),
    write(alice, 0, [contact('甲2')]),
    write(bob, 0, [contact('乙')]),
  ]);
  assert.deepEqual(results.slice(0, 2).map((r) => r.status).sort(), [200, 409]);
  assert.equal(results[2].status, 200);
  assert.equal((await write(bob, 0, [contact('已过期')])).status, 409);
  assert.equal((await write(alice, 1, [contact('甲3')])).status, 200);
  await DB.prepare(`CREATE TRIGGER fail_insert BEFORE INSERT ON hub_personal_records
    BEGIN SELECT RAISE(ABORT, 'test'); END`).run();
  // Revision 2 exists for Alice. Bob's failed write should not report a stale revision.
  assert.equal((await write(bob, 1, [contact('乙2')])).status, 503);
  const snapshot = await read(bob);
  assert.equal(snapshot.revision, 1);
  assert.equal(snapshot.data.contacts[0].name, '乙');
});

test('AI uses the authenticated account for revision checks, profile IDs and evidence', async (t) => {
  const { invoke, prompts, write } = fixture(t);
  await write(owner, 0, imported('原业主'));
  await write(alice, 0, imported('甲'));
  await write(bob, 0, imported('乙'));
  await write(bob, 1, [contact('其他联系人', 'only-bob')]);
  const profile = { mode: 'profile', table: 'contacts', id: 'p1', revision: 1 };
  assert.equal((await invoke(alice, { ...profile, revision: 2 }, analysis)).status, 409);
  assert.equal((await invoke(alice, { ...profile, id: 'only-bob' }, analysis)).status, 422);
  assert.equal(prompts.length, 0);
  assert.equal((await invoke(alice, profile, analysis)).status, 200);
  assert.match(prompts[0], /甲公司/);
  assert.doesNotMatch(prompts[0], /乙|原业主|咨询/);
  assert.equal((await invoke(owner, profile, analysis)).status, 200);
  assert.match(prompts[1], /原业主/);
  assert.doesNotMatch(prompts[1], /甲|乙|咨询/);
});
