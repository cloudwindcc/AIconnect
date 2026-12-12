import { test, expect } from 'vitest';
import {
  active,
  empty,
  cashflow,
  canIntroduce,
  reminders,
  paths,
  review,
  today,
} from '../src/domain/workspace.js';
import { suggestMatches } from '../src/domain/assistant.js';
test('cashflow keeps currencies, signed fees, deposits, refunds and actual costs separate', () => {
  const d = empty();
  d.engagements = [
    { id: 'e', currency: 'HKD', amount: 5000 },
    { id: 'b', currency: 'USD', amount: 300 },
  ];
  d.milestones = [
    { engagementId: 'e', status: '已验收', amount: 2500, due: today(-1) },
    { engagementId: 'e', status: '待验收', amount: 2500 },
  ];
  d.payments = [
    { engagementId: 'e', kind: '回款', amount: 2000, date: today() },
    { engagementId: 'e', kind: '退款', amount: 500, date: today() },
  ];
  d.costs = [
    { engagementId: 'e', amount: 126.15 },
    { engagementId: 'e', amount: 21.1 },
  ];
  const result = cashflow(d, today().slice(0, 7));
  expect(result.HKD).toMatchObject({
    signed: 5000,
    received: 2000,
    due: 1000,
    overdue: 1000,
    refund: 500,
    period: 1500,
    contribution: 1352.75,
  });
  expect(result.USD).toMatchObject({ signed: 300, received: 0, due: 0 });
});
test('opt-outs, evidence and follow-up dates', () => {
  const d = empty();
  d.contacts = [{ id: 'a', cadence: '30', metAt: today(-29) }, { id: 'b', noContact: true }, { id: 'c' }];
  d.relationships = [
    { fromId: 'a', toId: 'b' },
    { fromId: 'b', toId: 'c' },
  ];
  expect(paths(d, 'a', 'c')).toEqual([]);
  expect(reminders(d)).toHaveLength(1);
  d.interactions.push({ date: today(), ownerId: 'a' });
  expect(reminders(d)).toHaveLength(0);
  const intro = { fromId: 'a', toId: 'b', expires: today(), left: '同意', right: '同意', scope: '业务方向' };
  expect(canIntroduce(intro, d.contacts)).toBeFalsy();
  d.contacts[1].noContact = false;
  expect(paths(d, 'a', 'c')).toEqual([['a', 'b', 'c']]);
  expect(canIntroduce(intro, d.contacts)).toBe(true);
  d.tasks.push({ promise: true, due: today(-2), status: '完成', completedAt: today(-1) });
  expect(review(active(d))[1][1]).toContain('0 / 1');
});
test('expanding a channel does not by itself qualify as a service provider', () => {
  const d = {
    needs: [{ id: 'a', ownerId: 'aa', name: '渠道拓展', tags: ['新能源', '海外营销'] }],
    resources: [
      { id: '1', ownerId: 'bb', name: '新能源产品' },
      { id: '2', ownerId: 'cc', name: '拓展海外市场', notes: '未说明对外服务能力' },
      { id: '3', ownerId: 'dd', name: '海外营销', notes: '曾获投资' },
    ],
  };
  expect(suggestMatches(d).map((x) => [x.resourceId, x.restricted])).toEqual([['3', false]]);
});
test('a local landing option needs overlapping geography and is explicitly tentative', () => {
  const d = {
    needs: [{ id: 'n', name: '渠道拓展', ownerId: 'co', regions: ['甲市'] }],
    resources: [
      { id: 'a', ownerId: 'p', name: '企业落地协助', regions: ['甲市'] },
      { id: 'b', ownerId: 'q', name: '企业落地协助', regions: ['乙市'] },
      { id: 'c', ownerId: 'r', name: '零售渠道拓展', regions: ['乙市'] },
    ],
  };
  const suggestions = suggestMatches(d);
  expect(suggestions).toHaveLength(1);
  expect(suggestions[0]).toMatchObject({
    resourceId: 'a',
    service: expect.stringContaining('落地'),
    nextStep: expect.stringContaining('是否'),
  });
});
