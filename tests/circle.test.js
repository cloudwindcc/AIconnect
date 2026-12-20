import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { circleCards, circleMatches } from '../src/domain/circle.js';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-05T17:00:00Z')); // 6 January in Hong Kong
});
afterEach(() => vi.useRealTimers());

const contact = { id: 'p1', name: '陈女士', organization: '测试协会', title: '秘书长' };
const company = { id: 'c1', name: '测试企业', region: '广东', city: '深圳', industry: '制造业' };
const need = { id: 'n1', ownerId: 'p1', name: '采购供应链认证培训', regions: ['香港'] };
const resource = { id: 'r1', ownerId: 'p1', name: '海外营销', regions: ['香港'] };
const local = { contacts: [contact], needs: [need], resources: [resource] };

describe('authorized directory projections', () => {
  it('projects just the shareable fields and never joins private records', () => {
    const data = {
      contacts: [{
        ...contact, regions: ['香港', '香港'], industries: ['教育'], capabilities: ['采购认证'],
        phone: 'private', memberNo: 'private', address: 'private', email: 'private', alias: 'private',
        wechat: 'private', trust: 'private', notes: 'private', sourceText: 'private', advisor: true,
      }],
      companies: [{ ...company, mainBusiness: '工业自动化', revenue: 500, painPoints: ['private'] }],
      affiliations: [{ id: 'private', contactId: 'p1', companyId: 'c1', title: 'private' }],
      needs: [{ ...need, tags: ['CIPS'], notes: 'private', amount: 100000, currency: 'HKD' }],
      resources: [{ ...resource, name: '跨境支付', fee: 5, notes: 'private', expires: '2026-01-06' }],
      deals: [{ name: 'private' }], tasks: [{ title: 'private' }], inquiries: [{ name: 'private' }],
    };
    const before = structuredClone(data);
    expect(circleCards(data)).toEqual([
      {
        id: 'c1', kind: 'companies', name: '测试企业', title: '', organization: '',
        regions: ['广东', '深圳'], industries: ['制造业'], capabilities: ['工业自动化'],
        needs: [], resources: [],
      },
      {
        ...contact, kind: 'contacts', regions: ['香港'], industries: ['教育'], capabilities: ['采购认证'],
        needs: [{ name: need.name, tags: ['CIPS'], regions: ['香港'], restricted: false }],
        resources: [{ name: '跨境支付', tags: [], regions: ['香港'], restricted: true }],
      },
    ]);
    expect(data).toEqual(before);
  });

  it('drops embedded direct channels, suspicious tokens and malformed values before truncating', () => {
    const sensitive = [
      '+852 9123 4567', '（＋８６）１３８ ００１３ ８０００', '９１２３－４５６７',
      'secret@exam\u200Bple.test', '业务 https://example.test', 'example.com/path', '微信: abc_xyz',
      'W e C h a t : user', 'VX:secret', 'V:secret', 'QQ 12345', '会员编号: zzz', '香港地址: 中环',
      '123e4567-e89b-12d3-a456-426614174000', 'a'.repeat(80) + ' @example.test',
      { name: 'private' }, ['private'], 123,
    ];
    const cards = circleCards({
      contacts: [
        { ...contact, organization: 'mail@example.test', title: '秘书长 138-0013-8000', capabilities: ['工业设计', ...sensitive] },
        { id: 'private' }, { id: 'p2', name: '微信: abc_xyz' },
      ],
      needs: [{ ...need, tags: sensitive, regions: sensitive }],
      resources: [{ ...resource, name: '找我 www.example.com' }],
    });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      name: contact.name, organization: '', title: '', capabilities: ['工业设计'],
      needs: [{ name: need.name, regions: [], tags: [] }], resources: [],
    });
  });

  it('only public changes affect the projection and source ordering does not matter', () => {
    const other = { ...resource, id: 'r2', name: '工业自动化' };
    const data = { ...local, contacts: [contact, { id: 'p2', name: '其他人' }], resources: [resource, other] };
    const original = JSON.stringify(circleCards(data));
    const changed = {
      ...data,
      contacts: [data.contacts[1], { ...contact, email: 'changed@example.test' }],
      resources: [{ ...other, notes: '非公开内容' }, resource],
    };
    expect(JSON.stringify(circleCards(changed))).toBe(original);
    expect(circleCards({ ...changed, contacts: [{ ...contact, title: '已修改' }] })).not.toEqual(circleCards(data));
  });

  it.each([
    { archived: true }, { noContact: true }, { doNotContact: true }, { blocked: true },
    { consent: false }, { conflict: true }, { cadence: '暂停' }, { permission: '拒绝' },
    { status: '已关闭' }, { status: '已撤回' }, { preference: '勿扰' }, { shareConsent: false },
    { expires: '2026-01-05' }, { expires: '非日期' }, { status: '拒絕' }, { consent: '否' },
  ])('excludes unavailable parties and signals %o', (patch) => {
    expect(circleCards({ ...local, contacts: [{ ...contact, ...patch }] })).toEqual([]);
    const [visible] = circleCards({
      ...local, needs: [{ ...need, ...patch }], resources: [{ ...resource, ...patch }],
    });
    expect(visible.needs).toEqual([]);
    expect(visible.resources).toEqual([]);
  });

  it('uses Hong Kong dates and omits orphaned or unavailable signals', () => {
    const [card] = circleCards({
      ...local, needs: [{ ...need, due: '2026-01-05' }, { ...need, ownerId: 'missing' }],
      resources: [{ ...resource, availableFrom: '2026-01-07' }],
    });
    expect(card.needs).toEqual([]);
    expect(card.resources).toEqual([]);
  });
});

describe('cross-space matches', () => {
  const remote = {
    id: 'p1', kind: 'contacts', name: '受邀人', regions: ['香港'], industries: [],
    capabilities: ['CIPS'], needs: [{ name: '希望海外营销', regions: ['香港'] }], resources: [],
  };

  it('matches both directions with aliases independent of local IDs and no private metadata', () => {
    const before = structuredClone({ local, remote });
    const matches = circleMatches(local, [remote]);
    expect(matches).toHaveLength(2);
    expect(matches).toContainEqual({
      cardId: 'p1', localId: 'n1', localTable: 'needs', remoteName: 'CIPS', restricted: false,
      scenario: '待确认', matchType: '资源匹配',
      reasons: expect.arrayContaining([expect.stringContaining('采购认证')]), score: expect.any(Number),
    });
    expect(matches).toContainEqual({
      cardId: 'p1', localId: 'r1', localTable: 'resources', remoteName: '希望海外营销', restricted: false,
      scenario: '销售增长', matchType: '供需匹配',
      reasons: expect.arrayContaining([expect.stringContaining('海外营销')]), score: expect.any(Number),
    });
    expect({ local, remote }).toEqual(before);
  });

  it('never pairs two outside cards or two local records and does not infer capacity from biography', () => {
    const demand = { ...remote, id: 'alias-1', capabilities: [] };
    const provider = { ...remote, id: 'alias-2', needs: [], capabilities: ['海外营销'] };
    expect(circleMatches({}, [demand, provider])).toEqual([]);
    const both = { ...local, companies: [company], needs: [{ ...need, ownerId: 'c1', name: '海外营销' }] };
    expect(circleMatches(both, [])).toEqual([]);
    expect(circleMatches(both, [{
      ...provider, capabilities: [], title: '海外营销', name: '海外营销', industries: ['海外营销'], notes: '海外营销',
    }])).toEqual([]);
  });

  it('honors explicit review flags and keeps the best match for one card and local item', () => {
    const cards = [{
      ...remote, needs: [], capabilities: ['采购认证'],
      resources: [{ name: '采购认证', restricted: true, regions: ['香港'] }, { name: '采购资格证' }],
    }];
    const result = circleMatches(local, cards);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ localTable: 'needs', restricted: true, remoteName: '采购认证' });
    const finance = { ...local, needs: [{ ...need, name: '跨境支付' }] };
    expect(circleMatches(finance, [{ ...remote, needs: [], capabilities: ['支付服务'] }])[0].restricted).toBe(true);
  });

  it('does not infer certification from a generic supply chain service', () => {
    expect(circleMatches(local, [{ ...remote, capabilities: ['供应链配送'], needs: [] }])).toEqual([]);
  });

  it('rejects hidden, expired, region-incompatible and ownerless signals in either direction', () => {
    expect(circleMatches({ ...local, contacts: [] }, [remote])).toEqual([]);
    expect(circleMatches({ ...local, contacts: [{ ...contact, noContact: true }] }, [remote])).toEqual([]);
    expect(circleMatches(local, [{ ...remote, status: '拒绝' }])).toEqual([]);
    expect(circleMatches({
      ...local, needs: [{ ...need, strictRegion: true, regions: ['北京'] }], resources: [{ ...resource, blocked: true }],
    }, [remote])).toEqual([]);
    expect(circleMatches(local, [{
      ...remote, capabilities: [], needs: [{ ...remote.needs[0], conflict: true }],
      resources: [{ name: '采购认证', expires: '2026-01-05' }],
    }])).toEqual([]);
  });
});
