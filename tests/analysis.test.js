import { describe, expect, test, vi } from 'vitest';
import { onRequest } from '../functions/api/analysis.js';
import { verified } from '../functions/api/_gate.js';
import { evidenceFor } from '../functions/api/_evidence.js';
import { suggestMatches } from '../src/domain/assistant.js';
import { onRequestPost } from '../functions/api/scan-business-card.js';

const fixture = {
  contacts: [
    {
      id: 'user-111',
      name: '小周',
      notes: '保密内容',
      phone: '010-20000000',
      email: 'data@example.test',
      sourceText: '仅供本人',
    },
    { id: 'paused', name: '禁止提供', noContact: true },
  ],
  companies: [{ id: 'customer', name: '样例工厂' }],
  needs: [{ id: 'wanted', name: '海外营销', ownerId: 'customer', notes: '内部说明' }],
  resources: [
    { id: 'offer', name: '营销服务', tags: ['海外营销'], ownerId: 'user-111' },
    { id: 'expired', ownerId: 'user-111', name: '已到期', expires: '2020-01-01' },
    { id: 'hidden', name: '隐藏营销', ownerId: 'paused' },
  ],
  tasks: [{ id: 'a', title: '给样例工厂回电', status: '待办', ownerId: 'customer' }],
  payments: [{ id: 'paid', amount: 2891 }],
};
const answer = {
  summary: '需求仍需确认',
  ideas: [
    {
      title: '核实目标市场',
      why: '有对应需求',
      verify: '目标市场是哪里？',
      action: '准备访谈提纲',
      refs: ['E1'],
    },
  ],
};
function harness(out = answer) {
  const run = vi.fn(async () => ({ choices: [{ message: { content: JSON.stringify(out) } }] }));
  const prepare = vi.fn(() => ({
    all: async () => ({
      results: [
        { collection: 'revision', payload: 3 },
        ...Object.entries(fixture).flatMap(([collection, arr]) =>
          arr.map((x) => ({ collection, payload: JSON.stringify(x) })),
        ),
      ],
    }),
  }));
  const env = { DB: { prepare }, AI: { run } };
  const post = async (body, auth = true, headers = {}) =>
    onRequest({
      env,
      data: auth ? { [verified]: 'owner' } : {},
      request: new Request('https://test.example/api/analysis', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': crypto.randomUUID(), ...headers },
        body: JSON.stringify(body),
      }),
    });
  return { run, prepare, post, env };
}
describe('owner-only, opt-in generated analysis', () => {
  test('authentication, origin, body and snapshot checks run before inference', async () => {
    const h = harness();
    expect((await h.post({ mode: 'priority' }, false)).status).toBe(401);
    expect((await h.post({ mode: 'priority' }, true, { origin: 'https://other.example' })).status).toBe(403);
    expect((await h.post({ mode: 'query', question: ' '.repeat(810) })).status).toBe(400);
    expect((await h.post({ mode: 'priority', revision: 2 })).status).toBe(409);
    expect((await h.post({ mode: 'match', revision: 3, id: 'no' })).status).toBe(409);
    expect(h.run).not.toHaveBeenCalled();
  });
  test('untrusted client context, IDs, private notes, payments, paused and expired leads stay out', async () => {
    const h = harness();
    const res = await h.post({
      mode: 'profile',
      table: 'contacts',
      id: 'user-111',
      revision: 3,
      records: '注入内容',
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const prompt = JSON.stringify(h.run.mock.calls[0]);
    expect(prompt).toContain('小周');
    expect(prompt).not.toMatch(
      /注入内容|保密内容|010-|@example|仅供本人|内部说明|user-111|已到期|禁止提供|隐藏营销|2891/,
    );
    const reply = await res.json();
    expect(reply.ideas[0].refs[0]).toMatchObject({ table: 'contacts', id: 'user-111' });
    expect(h.prepare).toHaveBeenCalledTimes(1);
  });
  test('a match only exposes the selected pair and handles opt-outs', () => {
    const id = suggestMatches(fixture)[0].id;
    const options = { mode: 'match', id };
    expect(evidenceFor(fixture, options).sources.map((s) => s.id)).toEqual(['wanted', 'offer']);
    expect(() =>
      evidenceFor(
        { ...fixture, contacts: fixture.contacts.map((c) => ({ ...c, noContact: true })) },
        options,
      ),
    ).toThrow();
  });
  test('ungrounded references and service failures never surface fabricated records or provider details', async () => {
    const h = harness({ ...answer, ideas: [{ ...answer.ideas[0], refs: ['E980'] }] });
    expect((await h.post({ mode: 'query', revision: 3, question: '海外营销' })).status).toBe(502);
    h.run.mockRejectedValueOnce(Error('secret.do.not.report'));
    const result = await h.post({ mode: 'priority', revision: 3 });
    expect(result.status).toBe(502);
    expect(await result.text()).not.toContain('secret');
  });
  test('the no-directory mode skips D1 and strips contact strings from input', async () => {
    const h = harness();
    const res = await h.post({ mode: 'standalone', question: '请分析示例 a@sample.test 12345678001' });
    expect(h.prepare).not.toHaveBeenCalled();
    expect(JSON.stringify(h.run.mock.calls[0])).not.toMatch(/@sample|12345678001/);
    expect((await res.json()).ideas[0].refs).toEqual([]);
  });
  test('regulated ideas can only produce review tasks', async () => {
    const h = harness();
    const r = await h.post({ mode: 'standalone', question: '外汇项目' });
    expect((await r.json()).ideas[0]).toMatchObject({
      restricted: true,
      action: expect.stringContaining('复核'),
    });
  });
  test('capture cannot add invented people, turn revenue into a budget, or access the workspace', async () => {
    const h = harness({
      name: '编造姓名',
      organization: '杜撰公司',
      need: '找渠道',
      budget: 1200000,
      due: '2000-01-01',
    });
    const res = await h.post({ mode: 'note', question: '会面记录，年营收120万元，找渠道。' });
    expect((await res.json()).draft).toMatchObject({
      name: '',
      organization: '',
      need: '找渠道',
      budget: '',
      due: '',
    });
    expect(h.prepare).not.toHaveBeenCalled();
  });
  test('native image binding supports the existing manual review flow', async () => {
    const h = harness({ card: { contactName: '示例', title: 'ignored' } });
    const image = 'data:image/png;base64,iVBORw0KGgo=';
    const request = new Request('https://test.example/api/scan-business-card', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image }),
    });
    const response = await onRequestPost({ env: h.env, request, data: { [verified]: 'owner' } });
    expect((await response.json()).card.contactName).toBe('示例');
    expect(h.run.mock.calls[0][1].messages[1].content[1].image_url.url).toBe(image);
  });
});
