import { test, expect } from 'vitest';
import { empty } from '../src/domain/workspace.js';
import { network, edgeKey } from '../src/domain/network.js';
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
