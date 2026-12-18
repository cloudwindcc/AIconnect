import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDatabase } from '../server/sqlite.mjs';
import { verified } from '../functions/api/_gate.js';
import { onRequest as workspace } from '../functions/api/workspace.js';
import { onRequest as circles } from '../functions/api/circles.js';

const requester = 'workspace-owner';
const provider = 'user:aaaa1111-1111-4111-8111-111111111111';
const third = 'user:bbbb2222-2222-4222-8222-222222222222';
const contact = { id: 'member-private', name: '受邀顾问', email: 'hidden@example.test', memberNo: 'M-888' };
const resource = { id: 'resource-private', ownerId: contact.id, name: '供应链培训', notes: '私有备注' };
const change = (record, table = 'contacts') => ({ table, record });

async function fixture(t) {
  const DB = openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const send = (actor, body, path = 'circles', headers = {}) => {
    const handler = path === 'workspace' ? workspace : circles;
    return handler({
      data: { [verified]: actor },
      env: { DB },
      request: new Request('https://example.test/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', ...headers },
        body: body && JSON.stringify(body),
      }),
    });
  };
  const call = async (actor, body, expected = 200, path) => {
    const response = await send(actor, body, path);
    assert.equal(response.status, expected, body?.action || path || 'overview');
    assert.match(response.headers.get('cache-control'), /no-store/);
    const result = await response.json();
    if (!response.ok) assert.deepEqual(Object.keys(result), ['error']);
    return result;
  };
  const write = (actor, revision, ...changes) =>
    call(actor, { revision, changes }, 200, 'workspace');
  const profile = async (actor, name) => {
    await call(actor, { action: 'profile', name });
    return (await call(actor)).profile.code;
  };
  const code = await profile(provider, '培训协会');
  const ownCode = await profile(requester, '申请方');
  await write(requester, 0, change({ id: 'local-anchor', name: '本地对接人' }));
  await write(provider, 0, change(contact), change(resource, 'resources'),
    change({ id: 'hidden', name: '未授权会员' }), change({ id: 'paused', name: '暂停会员', noContact: true }));
  const application = { action: 'apply', purpose: '寻找企业培训资源', code, anchorId: 'local-anchor' };
  const pending = async () => {
    await call(requester, application);
    const { id } = (await call(provider)).incoming.find((x) => x.status === 'pending');
    const { revision } = await call(provider, { action: 'preview', id });
    return { action: 'approve', id, revision, ids: [contact.id], days: 30 };
  };
  const approve = async () => {
    const approval = await pending();
    await call(provider, approval);
    const [card] = (await call(requester)).cards;
    return { action: 'introduce', grantId: approval.id, cardId: card.id, reason: '希望沟通培训方案' };
  };
  const expire = (id) =>
    DB.prepare('UPDATE hub_circle_grants SET expires_at=unixepoch() WHERE id=?').bind(id).run();
  return { call, send, write, ownCode, application, pending, approve, expire };
}

test('unverified and cross-site requests are rejected, and profile codes give no access to records', async (t) => {
  const { call, send, ownCode, application } = await fixture(t);
  const forged = { ...application, requester, provider, actor: requester, owner: true };
  await call(null, forged, 401);
  for (const actor of ['user:owner', true, 'user:bad', 'stranger@example.test']) {
    await call(actor, forged, 403);
  }
  const crossSite = await send(requester, application, 'circles', { origin: 'https://other.example.test' });
  assert.equal(crossSite.status, 403);
  await call(third, forged, 400); // The anchor belongs to a different space.
  await call(requester, { ...application, code: ownCode }, 400);
  await call(requester, { ...application, code: 'wrong' }, 400);
  assert.equal((await call(provider)).incoming.length, 0);
  await call(requester, { ...forged, actor: provider, ids: [contact.id], status: 'active' });
  const pending = await call(requester);
  assert.equal(pending.outgoing[0].status, 'pending');
  assert.deepEqual(pending.cards, []);
  assert.deepEqual(await call(provider, undefined, 200, 'circles?summary'), { pending: 1 });
  assert.deepEqual(await call(third, undefined, 200, 'circles?summary'), { pending: 0 });
  assert.doesNotMatch(JSON.stringify(await call(provider)), /local-anchor|本地对接人/);
  assert.doesNotMatch(JSON.stringify(pending), /受邀顾问|member-private|隐藏|供应链培训/);
});

test('only the provider reviews a pending grant, and a stale or invalid selection never succeeds', async (t) => {
  const { call, pending, write, application } = await fixture(t);
  const approval = await pending();
  const preview = { action: 'preview', id: approval.id };
  await call(requester, application, 409);
  for (const actor of [requester, third]) {
    await call(actor, preview, 409);
    await call(actor, { ...approval, provider }, 409);
    await call(actor, { action: 'decline', id: approval.id }, 409);
  }
  const { cards } = await call(provider, preview);
  assert.deepEqual(cards.map((x) => x.id).sort(), ['hidden', contact.id]);
  assert.doesNotMatch(JSON.stringify(cards), /hidden@example|M-888|私有备注|resource-private/);
  for (const ids of [[], [contact.id, contact.id], Array(201).fill('hidden')]) {
    await call(provider, { ...approval, ids }, 400);
  }
  await call(provider, { ...approval, days: 365 }, 400);
  for (const id of ['local-anchor', 'paused', 'inexistent']) {
    await call(provider, { ...approval, ids: [contact.id, id] }, 403);
  }
  await write(provider, 1, change({ ...contact, title: '已更新' }));
  await call(provider, approval, 409);
  assert.deepEqual((await call(requester)).cards, []);
  const { revision } = await call(provider, preview);
  assert.notEqual(revision, approval.revision);
  await call(provider, { ...approval, revision });
  assert.equal((await call(requester)).cards[0].title, '已更新');
});

test('simultaneous approvals select exactly one scope and cannot be replayed', async (t) => {
  const { call, send, pending } = await fixture(t);
  const approval = await pending();
  const results = await Promise.all([
    send(provider, approval),
    send(provider, { ...approval, ids: ['hidden'] }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const expected = results[0].ok ? contact.name : '未授权会员';
  assert.deepEqual((await call(requester)).cards.map((card) => card.name), [expected]);
  await call(provider, approval, 409);
  await call(provider, { action: 'decline', id: approval.id }, 409);
  await call(requester, { action: 'withdraw', id: approval.id }, 409);
});

test('a shared alias grants neither private access nor the ability to share the received card onward', async (t) => {
  const { call, ownCode, approve } = await fixture(t);
  const intro = await approve();
  const view = await call(requester);
  assert.notEqual(intro.cardId, contact.id);
  assert.equal(view.cards.length, 1);
  assert.equal(view.cards[0].resources[0].name, resource.name);
  assert.doesNotMatch(JSON.stringify(view), /member-private|resource-private|hidden@example|私有备注|M-888|未授权会员|暂停会员/);
  assert.deepEqual((await call(requester, undefined, 200, 'workspace')).data.contacts, [
    { id: 'local-anchor', name: '本地对接人' },
  ]);
  assert.deepEqual((await call(provider)).cards, []);
  assert.deepEqual((await call(third)).cards, []);
  await call(third, { action: 'apply', name: '另一机构', purpose: '合作', code: ownCode });
  const { id } = (await call(requester)).incoming[0];
  const { cards, revision } = await call(requester, { action: 'preview', id });
  assert.deepEqual(cards.map((c) => c.id), ['local-anchor']);
  const approveThird = { action: 'approve', id, revision, days: 90 };
  for (const key of [intro.cardId, contact.id]) {
    await call(requester, { ...approveThird, ids: [key] }, 403);
  }
  await call(requester, { ...approveThird, ids: ['local-anchor'] });
  const thirdView = await call(third);
  assert.deepEqual(thirdView.cards.map((c) => c.name), ['本地对接人']);
  assert.doesNotMatch(JSON.stringify(thirdView), /受邀顾问|供应链培训/);
});

test('introduction requests bind the alias to the grant and only the provider can respond once', async (t) => {
  const { call, send, approve } = await fixture(t);
  const intro = await approve();
  await call(provider, intro, 409);
  await call(third, { ...intro, requester }, 409);
  await call(requester, { ...intro, cardId: contact.id }, 409);
  await call(requester, { ...intro, grantId: 'other' }, 409);
  await call(requester, { ...intro, reason: ' ' }, 400);
  await call(requester, intro);
  await call(requester, intro, 409);
  const [entry] = (await call(provider)).introductions;
  assert.equal(entry.direction, 'incoming');
  assert.equal(entry.reason, intro.reason);
  assert.deepEqual((await call(third)).introductions, []);
  const reply = { action: 'reply', id: entry.id, accept: true, reply: '同意继续沟通' };
  await call(requester, reply, 409);
  await call(third, reply, 409);
  await call(provider, { ...reply, accept: 'yes' }, 409);
  const results = await Promise.all([send(provider, reply), send(provider, { ...reply, accept: false, reply: '婉拒' })]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const [out] = (await call(requester)).introductions;
  assert.equal(out.status, results[0].ok ? 'accepted' : 'declined');
  assert.equal(out.reply, results[0].ok ? reply.reply : '婉拒');
  await call(provider, reply, 409);
});

for (const [reason, patch] of [
  ['a public field changes', change({ ...contact, title: '新职务' })],
  ['a shared signal changes', change({ ...resource, name: '新资源' }, 'resources')],
  ['contact is paused', change({ ...contact, cadence: '暂停' })],
  ['contact is archived', change({ ...contact, archived: true })],
]) {
  test('cards and their introductions disappear when ' + reason, async (t) => {
    const { call, write, approve } = await fixture(t);
    const intro = await approve();
    await call(requester, intro);
    const [entry] = (await call(provider)).introductions;
    await write(provider, 1, change({ ...contact, notes: '绝不应传出' }));
    const unchanged = await call(requester);
    assert.equal(unchanged.cards.length, 1);
    assert.doesNotMatch(JSON.stringify(unchanged), /绝不应传出/);
    await write(provider, 2, patch);
    for (const actor of [requester, provider]) {
      const view = await call(actor);
      assert.deepEqual(view.cards, []);
      assert.deepEqual(view.introductions, []);
    }
    await call(requester, intro, 409);
    await call(provider, { action: 'reply', id: entry.id, accept: true }, 409);
  });
}

test('only the right party can close a pending grant and expired applications must be renewed', async (t) => {
  const { call, expire, pending } = await fixture(t);
  for (const [action, allowed, denied] of [['decline', provider, requester], ['withdraw', requester, provider]]) {
    const approval = await pending();
    const end = { action, id: approval.id };
    await call(denied, end, 409);
    await call(third, end, 409);
    await call(allowed, end);
    await call(provider, approval, 409);
  }
  const expired = await pending();
  await expire(expired.id);
  await call(provider, expired, 409);
  assert.deepEqual(await call(provider, undefined, 200, 'circles?summary'), { pending: 0 });
  assert.notEqual((await pending()).id, expired.id);
});

test('expiry and either party revoking invalidate the entire grant including previous aliases and messages', async (t) => {
  const { call, expire, approve } = await fixture(t);
  const seen = new Set();
  for (const who of [requester, provider, null]) {
    const intro = await approve();
    assert.ok(!seen.has(intro.cardId));
    seen.add(intro.cardId);
    await call(requester, intro);
    const [entry] = (await call(provider)).introductions;
    const revoke = { action: 'revoke', id: intro.grantId };
    await call(third, revoke, 409);
    if (who) await call(who, revoke);
    else await expire(intro.grantId);
    const view = await call(requester);
    assert.equal(view.outgoing.find((g) => g.id === intro.grantId).status, who ? 'revoked' : 'expired');
    assert.deepEqual(view.cards, []);
    assert.deepEqual(view.introductions, []);
    assert.deepEqual((await call(provider)).introductions, []);
    await call(requester, intro, 409);
    await call(provider, { action: 'reply', id: entry.id, accept: true }, 409);
  }
});

test('editing an active scope does not extend its lifetime or resurrect withdrawn aliases', async (t) => {
  const { call, approve } = await fixture(t);
  const intro = await approve();
  const id = intro.grantId;
  const before = await call(requester);
  const preview = { action: 'edit-preview', id };
  await call(requester, preview, 409);
  await call(third, preview, 409);
  const { revision, selected } = await call(provider, preview);
  assert.deepEqual(selected, [contact.id]);
  const edit = { action: 'adjust', id, revision, ids: [contact.id, 'hidden'], days: 180 };
  await call(requester, edit, 409);
  await call(provider, edit);
  await call(provider, edit, 409);
  const after = await call(requester);
  assert.equal(after.outgoing[0].expiresAt, before.outgoing[0].expiresAt);
  assert.equal(after.cards.length, 2);
  assert.equal(after.cards[0].id, intro.cardId);
  await call(requester, intro);
  await call(provider, { ...edit, revision: (await call(provider, preview)).revision, ids: ['hidden'] });
  assert.equal((await call(requester)).introductions.length, 0);
  await call(provider, { ...edit, revision: (await call(provider, preview)).revision });
  const restored = await call(requester);
  assert.equal(restored.cards.length, 2);
  assert.notEqual(restored.cards[0].id, intro.cardId);
  assert.equal(restored.introductions.length, 0);
});
