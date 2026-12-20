import { describe, expect, it } from 'vitest';
import { search, suggestMatches } from '../src/domain/assistant.js';
import { requiresReview } from '../src/domain/review.js';
import { circleMatches } from '../src/domain/circle.js';

function fixture(need = {}, resource = {}) {
  return {
    contacts: [{ id: 'alice' }, { id: 'bob' }],
    companies: [
      { id: 'buyer', name: '甲机构', businessUnits: ['业务发展', '采购'] },
      { id: 'seller', name: '乙企业', businessUnits: ['渠道', '分销'] },
    ],
    affiliations: [
      { contactId: 'alice', companyId: 'buyer', current: true, businessUnit: '业务发展' },
      { contactId: 'bob', companyId: 'seller', current: true, businessUnit: '渠道' },
    ],
    needs: [{ id: 'n', ownerId: 'alice', name: '寻找海外经销商', ...need }],
    resources: [{ id: 'r', ownerId: 'bob', name: '海外销售渠道', ...resource }],
  };
}

describe('business objectives and evidence', () => {
  it('infers channel growth from a legacy record without inventing a forecast', () => {
    const data = fixture();
    const before = structuredClone(data);
    expect(suggestMatches(data)[0]).toMatchObject({
      scenario: '销售增长', matchType: '资源匹配', outcome: expect.stringContaining('成交率'),
    });
    expect(data).toEqual(before);
  });

  it('evaluates procurement and price conditions without claiming achieved savings', () => {
    const data = fixture(
      { name: '采购工业机器人', amount: 2000, currency: 'CNY' },
      { name: '机器人整机供应', fee: 1900, currency: 'CNY' },
    );
    const [match] = suggestMatches(data);
    expect(match).toMatchObject({ scenario: '成本节约', matchType: '供需匹配' });
    expect(match.outcome).toContain('总成本');
    expect(match.outcome).not.toMatch(/\d/);
    data.resources[0].fee = 2100;
    expect(suggestMatches(data)).toEqual([]);
  });

  it('needs evidence beyond a shared industry, unit name or scenario', () => {
    const data = fixture(
      { name: '寻找合作机会', businessUnit: '研发', tags: ['机器人', '研发'], scenario: '销售增长' },
      { name: '可参加论坛', businessUnit: '研发', tags: ['机器人', '研发'], scenario: '销售增长' },
    );
    expect(suggestMatches(data)).toEqual([]);
    expect(suggestMatches(fixture({ scenario: '销售增长' }, { scenario: '成本节约' }))).toEqual([]);
    expect(suggestMatches(fixture({ matchType: '资源匹配' }, { matchType: '供需匹配' }))).toEqual([]);
  });

  it('keeps unsupported objectives unclassified and searchable without relying on company names', () => {
    const data = fixture({ name: 'CIPS 培训' }, { name: '采购认证培训' });
    expect(suggestMatches(data)[0]).toMatchObject({ scenario: '待确认', matchType: '资源匹配' });
    Object.assign(data.needs[0], { scenario: '成本节约', businessUnit: '供应保障', matchType: '资源匹配' });
    expect(search(data, '成本节约需求')[0].record.id).toBe('n');
    expect(search(data, '供应保障需求')[0].record.id).toBe('n');
  });
});

describe('organisations, independent business units and refusals', () => {
  it('matches each provider unit once, including a person and their employer representing one unit', () => {
    const data = fixture();
    data.resources.push(
      { ...data.resources[0], id: 'r2', ownerId: 'seller', businessUnit: '渠道', status: '已确认' },
      { ...data.resources[0], id: 'r3', ownerId: 'seller', businessUnit: '分销' },
    );
    expect(suggestMatches(data).map((m) => m.resourceId)).toEqual(['r2', 'r3']);
    data.matches = [{ needId: 'n', resourceId: 'r', status: '忽略' }];
    expect(suggestMatches(data).map((m) => m.resourceId)).toEqual(['r3']);
    data.introductions = [{ needId: 'n', resourceId: 'r', left: '拒绝' }];
    expect(suggestMatches(data)).toEqual([]);
  });

  it('does not route contacts around an organisation’s refusal or into their own company', () => {
    const data = fixture();
    data.companies[1].noContact = true;
    expect(suggestMatches(data)).toEqual([]);
    delete data.companies[1].noContact;
    data.relationships = [{ fromId: 'seller', toId: 'buyer', status: '拒绝' }];
    expect(suggestMatches(data)).toEqual([]);
    data.relationships = [];
    data.affiliations[1].companyId = 'buyer';
    expect(suggestMatches(data)).toEqual([]);
    expect(suggestMatches(fixture({ companyId: 'seller' }))).toEqual([]);
  });

  it('does not expose internal units in a cross-space match', () => {
    const data = fixture({ businessUnit: '私有名称', companyId: 'buyer' });
    const matches = circleMatches(data, [{ id: 'alias', capabilities: ['销售渠道'] }]);
    expect(matches).toHaveLength(1);
    expect(JSON.stringify(matches)).not.toMatch(/私有名称|buyer|甲机构/);
  });
});

describe('capital and project directions', () => {
  const need = { name: '机器人', capitalStage: 'A轮', capitalRole: '寻求资金' };
  const fund = { name: '机器人产业方向', capitalStage: 'A、B轮', capitalRole: '提供资金' };
  it('treats funding as regulated even when the title does not mention finance', () => {
    const data = fixture(need, fund);
    expect(suggestMatches(data)[0]).toMatchObject({
      scenario: '融资投资', matchType: '资金匹配', restricted: true,
      outcome: expect.stringContaining('尽调'), nextStep: expect.stringContaining('监管'),
    });
    expect(requiresReview(need)).toBe(true);
    expect(requiresReview(null, fund)).toBe(true);
    expect(requiresReview(null, null, { matchType: '资金匹配' })).toBe(true);
  });
  it('rejects incompatible sector, role or round and never treats product orders as fundraising', () => {
    for (const patch of [{ name: '新能源' }, { capitalRole: '提供项目' }, { capitalStage: 'Pre-A' }])
      expect(suggestMatches(fixture(need, { ...fund, ...patch }))).toEqual([]);
    expect(suggestMatches(fixture({ name: '采购机器人' }, fund))).toEqual([]);
    expect(suggestMatches(fixture({ name: '机器人融资' }, { name: '机器人寻找投资人' }))).toEqual([]);
    expect(suggestMatches(fixture({ name: '机器人寻找投资人' }, { name: '机器人产业基金' }))).toHaveLength(1);
  });
  it('lets an investor seek projects without matching a second investor', () => {
    const investor = { ...need, capitalRole: '寻找项目' };
    expect(suggestMatches(fixture(investor, fund))).toEqual([]);
    const [project] = suggestMatches(fixture(investor, { ...fund, capitalRole: '提供项目' }));
    expect(project.reasons[0]).toContain('项目线索');
    expect(project.restricted).toBe(true);
  });
});
