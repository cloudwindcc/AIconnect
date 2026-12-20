import { test, expect } from 'vitest';
import { empty } from '../src/domain/workspace.js';
import { signalContext, humanRoute, unitDirectory, unitId } from '../src/domain/business.js';
import { suggestMatches } from '../src/domain/assistant.js';
import { network, edgeKey, businessLayout } from '../src/domain/network.js';
import { orbitLayout, orbitCapacity, orbitOrder, orbitSegment } from '../src/domain/orbit.js';

test('graphs keep evidence and suggestions distinct, skipping inferred, historical and missing links', () => {
  const data = empty();
  data.contacts = [{ id: 'p' }, { id: 's' }, { id: 'other' }];
  data.companies = [{ id: 'org' }];
  data.affiliations = [
    { contactId: 'p', companyId: 'org', title: '经理', current: true },
    { contactId: 's', companyId: 'org', title: '顾问', current: false },
  ];
  data.relationships = [
    { fromId: 'org', toId: 'p', kind: '合作伙伴' },
    { fromId: 's', toId: 'p', kind: '待核实' },
    { fromId: 'other', toId: 'absent', kind: '同事' },
    { fromId: 'p', toId: 'p', kind: '同事' },
  ];
  data.needs = [{ id: 'n', ownerId: 'p' }];
  data.resources = [{ id: 'r', ownerId: 's' }];
  const { nodes, edges } = network(data, [{ needId: 'n', resourceId: 'r' }]);
  expect(edges).toHaveLength(2);
  expect(edges[0]).toMatchObject({ id: edgeKey('org', 'p'), facts: ['经理', '合作伙伴'], suggestions: [] });
  expect(edges[1].facts).toEqual([]);
  expect(edges[1].suggestions).toHaveLength(1);
  expect(nodes.get('p').facts).toBe(1);
  expect(orbitOrder(nodes).map((n) => n.id)).toEqual(['p', 'org', 's', 'other']);
});

test('the grouped overview covers all records once even with disconnected cycles', () => {
  const data = empty();
  data.contacts = Array.from({ length: 100 }, (_, i) => ({ id: String(i) }));
  data.relationships = data.contacts.map(({ id }, i) => ({
    fromId: id, toId: String((i + 2) % 100), kind: '同事',
  }));
  const { nodes } = network(data);
  const ids = orbitOrder(nodes).map((n) => n.id);
  expect(ids).toHaveLength(100);
  expect(new Set(ids)).toEqual(new Set(nodes.keys()));
  expect(ids.slice(0, 50).every((id) => Number(id) % 2 === 0)).toBe(true);
});

test('circle layouts keep room for labels and motion at every group size', () => {
  for (const width of [275, 325, 375, 530, 620, 720, 930, 1136]) {
    const height = width < 620 ? 326 : 414;
    for (let count = 1; count <= orbitCapacity(width); count++) {
      const group = Array.from({ length: count }, (_, id) => ({ id, links: [] }));
      const layout = orbitLayout(group, width, height);
      expect(layout.size).toBe(count);
      const boxes = [];
      for (const { x, y, r } of layout.values()) {
        const marker = [x, y, r + 6, r + 6];
        const label = [x, y + r + 13, width >= 930 ? 39 : 32.5, 8];
        for (const [cx, cy, w, h] of [marker, label]) {
          expect(Math.min(cx - w, width - cx - w, cy - h, height - cy - h)).toBeGreaterThan(3.2);
          const overlaps = boxes.some(([px, py, pw, ph]) =>
            Math.abs(cx - px) < w + pw + 6.4 && Math.abs(cy - py) < h + ph + 5.6);
          expect(overlaps, `width ${width}, group size ${count}`).toBe(false);
        }
        boxes.push(marker, label);
      }
    }
  }
});

test('a link bends around an unrelated record without creating a new edge', () => {
  const a = { x: 50, y: 125 }, b = { x: 350, y: 125 };
  expect(orbitSegment(a, b, [a, b], 400, 250)).toBe('L');
  expect(orbitSegment(a, b, [a, b, { x: 200, y: 125 }], 400, 250)).toMatch(/^Q/);
});

function directory() {
  const data = empty();
  data.contacts = ['a', 'b', 'c'].map((id) => ({ id }));
  data.companies = ['left', 'right'].map((id) => ({ id, businessUnits: ['业务拓展', '其他部门'] }));
  data.affiliations = [
    { current: true, contactId: 'a', companyId: 'left', businessUnit: '业务拓展' },
    { current: true, contactId: 'c', companyId: 'right', businessUnit: '业务拓展' },
  ];
  data.relationships = [
    { fromId: 'a', toId: 'b', kind: '老同事' },
    { fromId: 'b', toId: 'c', kind: '商会伙伴' },
  ];
  data.needs = [{ id: 'n', ownerId: 'left', name: '寻找海外经销商', businessUnit: '业务拓展' }];
  data.resources = [{ id: 'r', ownerId: 'c', name: '海外销售渠道' }];
  return data;
}

test('a focused scenario links two distinct organisation units through real people', () => {
  const data = directory();
  const snapshot = structuredClone(data);
  const matches = suggestMatches(data);
  expect(matches).toHaveLength(1);
  const left = unitId('left', '业务拓展'), right = unitId('right', '业务拓展');
  const { nodes, edges, levels } = network(data, matches, matches[0]);
  expect(levels).toEqual([['a', 'b', 'c'], ['left', 'right'], [left, right]]);
  expect(nodes.size).toBe(7);
  expect(edges.filter((e) => e.suggestions.length).map((e) => e.id)).toEqual([edgeKey(left, right)]);
  expect(nodes.get(right).row.resources[0].id).toBe('r');
  expect(nodes.get(left).row.needs[0].id).toBe('n');
  expect(matches[0].reasons.join('')).toContain('人际路径');
  expect(businessLayout(levels, 338, 326).size).toEqual(nodes.size);
  expect(data).toEqual(snapshot);
});

test('suggestions, paused people, former staff and unverified connections never create introduction paths', () => {
  for (const change of [
    (d) => { d.contacts[1].noContact = true; },
    (d) => { d.contacts[1].cadence = '暂停'; },
    (d) => { d.affiliations[0].current = false; },
    (d) => { d.affiliations[0].businessUnit = '其他部门'; },
    (d) => { d.relationships[0].status = '待核实'; },
    (d) => { d.relationships[0].kind = '候选匹配'; },
    (d) => { d.relationships[0].expires = '2000-01-01'; },
    (d) => { d.relationships[0].fromConsent = false; },
    (d) => { d.relationships = []; },
  ]) {
    const data = directory();
    change(data);
    expect(humanRoute(data, data.needs[0], data.resources[0])).toEqual([]);
  }
});

test('ambiguous employers remain unassigned until an active link is explicitly chosen', () => {
  const data = directory();
  data.affiliations.push({ contactId: 'c', companyId: 'left', current: true });
  const row = data.resources[0];
  row.businessUnit = '海外业务';
  expect(signalContext(data, row)).toMatchObject({ company: null, ambiguous: true });
  expect(unitDirectory(data).size).toBe(4);
  row.companyId = 'right';
  expect(unitDirectory(data).get(unitId('right', row.businessUnit)).resources).toEqual([row]);
  data.affiliations[1].current = false;
  expect(signalContext(data, row).invalid).toBe(true);
  expect(suggestMatches(data)).toHaveLength(0);
});
