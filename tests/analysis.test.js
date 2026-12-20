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
function harness(out = answer, records = fixture) {
  const run = vi.fn(async () => ({ choices: [{ message: { content: JSON.stringify(out) } }] }));
  const prepare = vi.fn(() => ({
    all: async () => ({
      results: [
        { collection: 'revision', payload: 3 },
        ...Object.entries(records).flatMap(([collection, arr]) =>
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

const trade = {
  contacts: [
    { id: 'producer-person', name: '甲经理', phone: '2345 6789' },
    { id: 'channel-person', name: '乙经理', email: 'nobody@example.test' },
    { id: 'former', name: '前任经理' },
    { id: 'other', name: '其他部门经理' },
    { id: 'paused', name: '已暂停经理', noContact: true },
  ],
  companies: [
    { id: 'producer-co', name: '甲工厂', businessUnits: ['出口业务', '制造'] },
    { id: 'channel-co', name: '乙商会', businessUnits: ['海外服务', '培训'] },
  ],
  affiliations: [
    { contactId: 'producer-person', companyId: 'producer-co', current: true, businessUnit: '出口业务' },
    { contactId: 'former', companyId: 'channel-co', current: false, businessUnit: '海外服务' },
    { contactId: 'other', companyId: 'channel-co', current: true, businessUnit: '培训' },
    { contactId: 'paused', companyId: 'channel-co', current: true, businessUnit: '海外服务' },
    { contactId: 'channel-person', companyId: 'channel-co', current: true, businessUnit: '海外服务' },
  ],
  relationships: [
    { fromId: 'channel-person', toId: 'producer-person', kind: '相识于活动', notes: '秘密备注' },
  ],
  needs: [
    { id: 'sell', ownerId: 'producer-person', name: '找经销商', amount: 631427, currency: 'USD' },
    { id: 'buy', ownerId: 'producer-co', name: '采购设备', businessUnit: '制造', scenario: '成本节约' },
    { id: 'raise', ownerId: 'producer-co', name: '新产线', capitalRole: '寻求资金', capitalStage: 'A轮' },
  ],
  resources: [
    { id: 'channel', ownerId: 'channel-co', name: '经销商引荐', businessUnit: '海外服务' },
    { id: 'vendor', ownerId: 'channel-co', name: '设备供应', businessUnit: '工装' },
    { id: 'capital', ownerId: 'channel-co', name: '产业合作方', capitalRole: '提供资金', capitalStage: 'A轮' },
  ],
};

describe('business scenarios in selected AI evidence', () => {
  test('the two selected signals carry current company, unit and direct relationship evidence only', () => {
    const id = suggestMatches(trade).find((m) => m.needId === 'sell').id;
    const { context, sources } = evidenceFor(trade, { mode: 'match', id });
    expect(sources.map((s) => s.id)).toEqual(['sell', 'channel']);
    expect(context.记录[0]).toMatchObject({ 归属: '甲经理', 关联机构: '甲工厂', 业务板块: '出口业务' });
    expect(context.记录[1]).toMatchObject({ 关联机构: '乙商会', 业务板块: '海外服务', 机构联系人: ['乙经理'] });
    expect(context.候选匹配[0]).toMatchObject({
      场景: '销售增长', 匹配类型: '资源匹配', 状态: '候选，未确认合作',
      已记录的直接人际关系: [['乙经理', '甲经理']], 验证目标: expect.any(String),
    });
    expect(JSON.stringify(context)).not.toMatch(
      /@example|producer-|channel-|前任经理|其他部门经理|已暂停经理|秘密备注|631427|USD|2345|设备供应|产业合作方/,
    );
  });

  test('no inferred ties or links through intermediaries become personal introductions', () => {
    const records = { ...trade, relationships: [
      { fromId: 'channel-person', toId: 'producer-person', kind: '候选' },
      { fromId: 'channel-person', toId: 'other', kind: '朋友' },
      { fromId: 'other', toId: 'producer-person', kind: '同学' },
    ] };
    const { context } = evidenceFor(records, { mode: 'query', question: '哪些板块有销售增长机会？' });
    expect(context.候选匹配).toHaveLength(1);
    expect(context.候选匹配[0].已记录的直接人际关系).toEqual([]);
    expect(JSON.stringify(context)).not.toContain('其他部门经理');
  });

  test('scene questions use the same suggested pairs and exclude unrelated matches', () => {
    const data = evidenceFor(trade, { mode: 'query', question: '哪些成本节约机会值得比价？' });
    expect(data.sources.map((s) => s.id)).toEqual(['buy', 'vendor']);
    expect(data.context.候选匹配[0]).toMatchObject({ 场景: '成本节约', 匹配类型: '供需匹配' });
    expect(evidenceFor(fixture, { mode: 'query', question: '融资投资机会' }).sources).toEqual([]);
  });

  test('an explicit unit narrows a scenario and unmatched needs do not fabricate a pairing', () => {
    const requests = [
      ...trade.needs,
      { id: 'more', ownerId: 'producer-co', name: '寻找经销商', businessUnit: '零售渠道', scenario: '销售增长' },
    ];
    const query = { mode: 'query', question: '零售渠道板块的销售增长机会' };
    const selected = evidenceFor({ ...trade, needs: requests }, query);
    expect(selected.sources.map((s) => s.id)).toEqual(['more', 'channel']);
    const unpaired = evidenceFor({ ...trade, needs: requests, resources: [] }, query);
    expect(unpaired.sources.map((s) => s.id)).toEqual(['more']);
    expect(unpaired.context.候选匹配).toEqual([]);
  });

  test('a second current appointment leaves the employer and unit of an unassigned need unconfirmed', () => {
    const records = {
      ...trade,
      companies: [...trade.companies, { id: 'other-role', name: '丙公司' }],
      affiliations: [...trade.affiliations, {
        contactId: 'producer-person', companyId: 'other-role', businessUnit: '独立业务', current: true,
      }],
    };
    const { context } = evidenceFor(records, { mode: 'query', question: '找经销商' });
    expect(context.记录.find((r) => r.事项 === '找经销商')).toMatchObject({ 关联机构: '待确认', 业务板块: '待确认' });
  });

  test('an explicit capital role limits actions to review even with neutral titles and model output', async () => {
    const h = harness(answer, trade);
    const result = await h.post({ mode: 'query', question: '资金匹配', revision: 3 });
    expect(result.status).toBe(200);
    const input = JSON.parse(h.run.mock.calls[0][1].messages[1].content);
    expect(input.候选匹配[0]).toMatchObject({ 场景: '融资投资', 匹配类型: '资金匹配', 状态: '候选，仅限合规复核' });
    expect(input.记录[0]).toMatchObject({ capitalRole: '寻求资金', capitalStage: 'A轮' });
    expect((await result.json()).ideas[0]).toMatchObject({ restricted: true, action: expect.stringContaining('复核') });
  });

  test('free-text units are redacted, and missing labels never reveal internal IDs', () => {
    const records = {
      companies: [{ id: 'private-key', businessUnits: ['企业服务 6888 1122', '微信号：testprivate'] }],
    };
    const { context } = evidenceFor(records, { mode: 'profile', table: 'companies', id: 'private-key' });
    expect(JSON.stringify(context)).not.toMatch(/private-key|6888|testprivate/);
  });
});
