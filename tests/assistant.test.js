import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { brief, parseNote, search, suggestMatches } from '../src/domain/assistant.js';

beforeEach(() => {
  vi.useFakeTimers();
  // Tuesday in Hong Kong, still Monday in UTC.
  vi.setSystemTime(new Date('2026-01-05T17:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('local capture drafts', () => {
  it('separates home from target, a budget from revenue, and a reply from a lead', () => {
    expect(
      parseNote('广州工业自动化公司的陈总想找泰国经销商，年收入3亿元，市场预算60万元，我答应周三前回复。'),
    ).toEqual({
      name: '陈总',
      organization: '',
      region: '中国大陆',
      city: '广州',
      industry: '工业自动化',
      need: '找泰国经销商',
      targetRegion: '泰国',
      budget: 600000,
      currency: '',
      resource: '',
      task: '我答应周三前回复',
      due: '2026-01-07',
    });
  });
  it('retains an ambiguous relative date in the task text', () => {
    const draft = parseNote(
      '通过小林认识了夏总，杭州做储能，想进入东南亚市场，有自己的工厂。我答应下周介绍朋友给他。',
    );
    expect(draft).toMatchObject({
      name: '夏总',
      resource: '工厂',
      targetRegion: '东南亚',
      due: '',
      task: '我答应下周介绍朋友给他',
    });
  });
  it('keeps absent fields empty and recognizes Hong Kong dates and currency', () => {
    expect(Object.values(parseNote('')).every((x) => x === '')).toBe(true);
    expect(parseNote('认识了Alice，她在青藤软件有限公司工作，年营收5亿，暂无需求，明天回复。')).toMatchObject(
      {
        name: 'Alice',
        organization: '青藤软件有限公司',
        budget: '',
        currency: '',
        need: '',
        due: '2026-01-07',
      },
    );
    expect(parseNote('预算约2.5万港币，提醒我下周一联系')).toMatchObject({
      budget: 25000,
      currency: 'HKD',
      due: '2026-01-12',
    });
    expect(parseNote('预算 USD 120,000，提醒我2026年2月30日回复')).toMatchObject({
      budget: 120000,
      currency: 'USD',
      due: '',
    });
  });
});

function fixture() {
  return {
    contacts: [
      {
        id: 'p',
        name: '陈总',
        advisor: true,
        regions: ['香港'],
        industries: ['零售'],
        capabilities: ['企业服务'],
      },
      { id: 'q', name: 'Alice' },
    ],
    companies: [{ id: 'c', name: '测试公司', industry: '零售' }],
    needs: [{ id: 'n', ownerId: 'c', name: '寻找经销商', regions: ['泰国'], amount: 5000, currency: 'USD' }],
    resources: [{ id: 'r', ownerId: 'p', name: '东南亚销售渠道', regions: ['泰国'], status: '已确认' }],
  };
}

describe('evidence-based private matches', () => {
  it('returns stable suggestions with no phantom opportunities, graph edges or amounts', () => {
    const data = fixture();
    const snapshot = structuredClone(data);
    const first = suggestMatches(data);
    expect(first).toEqual(suggestMatches(data));
    expect(data).toEqual(snapshot);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ needId: 'n', resourceId: 'r', restricted: false, score: 50 });
    expect(first[0]).not.toHaveProperty('estimatedValue');
    expect(first[0].reasons.join(' ')).not.toContain('关系');
    data.resources[0].name = '其他资源';
    expect(suggestMatches(data)).toEqual([]);
    expect(suggestMatches({})).toEqual([]);
  });
  it('ranks stronger evidence first, without treating a resource amount as the service fee', () => {
    const data = fixture();
    data.needs[0].due = '2026-01-20';
    Object.assign(data.resources[0], {
      availableFrom: '2026-01-18',
      fee: 4500,
      amount: 600000,
      currency: 'USD',
    });
    data.resources.push({ id: 'r2', ownerId: 'q', name: 'Distributors' });
    data.relationships = [{ fromId: 'c', toId: 'p', kind: '共同项目', status: '已确认' }];
    expect(suggestMatches(data).map((x) => x.score)).toEqual([90, 25]);
    data.resources[0].fee = 9000;
    expect(suggestMatches(data).map((x) => x.resourceId)).toEqual(['r2']);
    data.resources[0].currency = 'HKD';
    expect(suggestMatches(data).map((x) => x.score)).toEqual([80, 25]);
  });
  it.each([
    { ownerId: 'c' },
    { archived: true },
    { consent: false },
    { status: '已关闭' },
    { status: '拒绝引荐' },
    { conflict: true },
    { blocked: true },
    { doNotContact: true },
    { expires: '2026-01-05' },
  ])('excludes unavailable resource %o', (patch) => {
    const data = fixture();
    Object.assign(data.resources[0], patch);
    expect(suggestMatches(data)).toEqual([]);
  });
  it('respects archived owners, duplicates, consent and reviewed IDs', () => {
    const data = fixture();
    for (const extra of [
      { contacts: [{ id: 'p', archived: true }] },
      { contacts: [{ id: 'p', noContact: true }] },
      { contacts: [{ id: 'p', cadence: '暂停' }] },
      { companies: [{ id: 'c', possibleDuplicateId: 'p' }] },
      { affiliations: [{ companyId: 'c', contactId: 'p', current: true }] },
      { relationships: [{ fromId: 'p', toId: 'c', status: '已拒绝' }] },
      { introductions: [{ needId: 'n', resourceId: 'r', toConsent: false }] },
      { introductions: [{ fromId: 'p', toId: 'c', left: '已撤回', right: '同意' }] },
      { introductions: [{ fromId: 'c', toId: 'p', left: '同意', right: '拒绝' }] },
      { deals: [{ needId: 'n', resourceId: 'r', stage: '暂停' }] },
      { matches: [{ needId: 'n', resourceId: 'r', status: '忽略' }] },
      { matches: [{ needId: 'n', resourceId: 'r', status: '已立项' }] },
    ])
      expect(suggestMatches({ ...data, ...extra })).toEqual([]);
  });
  it('selects one candidate per need and provider, and suppresses reviewed duplicates', () => {
    const data = fixture();
    data.resources.unshift({ id: 'r2', ownerId: 'p', name: '分销商' });
    expect(suggestMatches(data).map((x) => x.resourceId)).toEqual(['r']);
    data.matches = [{ needId: 'n', resourceId: 'r2', status: '忽略' }];
    expect(suggestMatches(data)).toEqual([]);
  });
  it('does not recommend a second capital provider to an investor seeking targets', () => {
    const data = fixture();
    data.needs[0].name = '寻找投资标的';
    data.resources[0].name = '股权投资机构';
    expect(suggestMatches(data)).toEqual([]);
    data.resources[0].name = '创业项目推荐';
    expect(suggestMatches(data)).toHaveLength(1);
  });
  it('does not match industry alone to a funding need and flags restricted matches', () => {
    const data = fixture();
    Object.assign(data.needs[0], { name: '机器人企业融资', stage: 'B' });
    data.resources[0].name = '工业机器人';
    expect(suggestMatches(data)).toEqual([]);
    data.resources[0].name = '机器人产业投资';
    data.resources[0].stages = ['A'];
    expect(suggestMatches(data)).toEqual([]);
    data.resources[0].stages = ['B'];
    expect(suggestMatches(data)[0]).toMatchObject({
      restricted: true,
      nextStep: expect.stringContaining('监管'),
    });
  });
});

describe('local search and meeting briefs', () => {
  it('finds the right person through direct facts, relationships, roles and resources', () => {
    const data = fixture();
    data.affiliations = [{ contactId: 'p', companyId: 'c', title: '经理', current: true }];
    data.relationships = [{ fromId: 'p', toId: 'q', kind: '同事' }];
    for (const query of [
      '我认识哪些在香港做企业服务的人？',
      '谁能够帮我找东南亚的经销商？',
      '谁认识Alice？',
      '会前简报 陈总',
      '香港的顾问',
      '谁在测试公司工作？',
    ]) {
      expect(
        search(data, query).map((x) => x.record.id),
        query,
      ).toEqual(['p']);
    }
    expect(search(data, '泰国资源')[0].table).toBe('resources');
    expect(search(data, '')).toEqual([]);
  });
  it('uses local dates for open and overdue commitments', () => {
    const data = fixture();
    data.tasks = [
      { id: 't1', ownerId: 'p', title: '送样', due: '2026-01-05' },
      { id: 't2', ownerId: 'q', title: '确认', due: '2026-01-06' },
      { id: 't3', ownerId: 'p', title: '已办', due: '2025-05-20', status: '完成' },
      { id: 't4', ownerId: 'p', title: '归档', due: '2025-05-20', archived: true },
      { id: 't5', ownerId: 'q', title: '无日期' },
    ];
    const ids = (q) => search(data, q).map((x) => x.record.id);
    expect(ids('我有哪些逾期承诺？')).toEqual(['t1']);
    expect(ids('我答应过哪些人提供帮助但还没完成')).toEqual(['t1', 't2', 't5']);
    expect(ids('今天跟进谁')).toEqual(['t2']);
    expect(ids('我的本周任务')).toEqual(['t1', 't2']);
  });
  it("summarizes active items without revealing raw notes or another person's tasks", () => {
    const data = fixture();
    data.contacts[0].sourceText = '不应显示';
    data.interactions = [
      { ownerId: 'p', date: '2025-12-23', notes: '旧记录' },
      { ownerId: 'p', date: '2025-12-29', notes: '确认方案' },
    ];
    data.tasks = [
      { ownerId: 'p', title: '送样', due: '2026-01-05' },
      { ownerId: 'q', title: '代办' },
    ];
    const report = brief(data, 'p');
    expect(report).toContain('确认方案');
    expect(report).toContain('已逾期 送样');
    expect(report).not.toMatch(/不应显示|代办|旧记录/);
    expect(brief(data, 'missing')).toContain('尚无');
  });
});
