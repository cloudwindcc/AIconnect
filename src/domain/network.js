import { humanRoute, recordedRelation, signalContext, signalPeople, unitDirectory, unitId } from './business.js';
import { display } from './workspace.js';

export const edgeKey = (a, b) => JSON.stringify([a, b].sort());
export const short = (text, limit) => {
  let result = '';
  for (const char of text) {
    limit -= char.codePointAt(0) > 255 ? 1 : 0.57;
    if (limit < 0) return [...result].slice(0, -1).join('') + '…';
    result += char;
  }
  return result;
};
export const kind = (n) => (n.table === 'units' ? '业务板块' : n.table === 'companies' ? '企业或组织' : n.row.advisor ? '顾问' : '联系人');
export const caption = (n) => n.row.shortName || display(n.row);
export const initials = (n) =>
  /^[a-z]/i.test(caption(n)) ? caption(n).slice(0, 2).toUpperCase() : [...caption(n)][0];

export function network(data, matches, focus = null) {
  const nodes = new Map();
  for (const table of ['contacts', 'companies']) {
    for (const row of data[table]) nodes.set(row.id, { id: row.id, row, table, links: [] });
  }
  const units = unitDirectory(data);
  for (const [id, row] of units) nodes.set(id, { id, row, table: 'units', links: [] });
  const links = new Map();
  function add(a, b, detail, suggestion = false) {
    if (!nodes.has(a) || !nodes.has(b) || a === b) return;
    const id = edgeKey(a, b);
    if (!links.has(id)) {
      const edge = { id, a, b, facts: [], suggestions: [] };
      links.set(id, edge);
      nodes.get(a).links.push(edge);
      nodes.get(b).links.push(edge);
    }
    const edge = links.get(id);
    if (suggestion) edge.suggestions.push(detail);
    else edge.facts.push(detail);
  }
  for (const unit of units.values()) add(unit.companyId, unit.id, '业务板块');
  // Unlinked or historical appointments stay in the profile, not the path graph.
  for (const f of data.affiliations) if (f.current === true) add(f.contactId, f.companyId, f.title || '任职');
  for (const r of data.relationships) {
    if (recordedRelation(r)) add(r.fromId, r.toId, r.kind);
  }
  const needs = new Map(data.needs.map((x) => [x.id, x]));
  const resources = new Map(data.resources.map((x) => [x.id, x]));
  const included = new Set();
  const sides = [];
  let route = [];
  function endpoint(row, routePerson) {
    const { company, unit } = signalContext(data, row);
    // A personal signal with no named unit belongs to its recorded owner.
    const id = company && unit ? unitId(company.id, unit) : row.ownerId;
    if (focus) {
      included.add(id);
      included.add(row.ownerId);
      if (company) included.add(company.id);
      const contact = routePerson || signalPeople(data, row)[0];
      if (contact) included.add(contact.id);
      sides.push([contact?.id, company?.id, company && unit ? id : null]);
    }
    return id;
  }
  for (const m of focus ? [focus] : matches || []) {
    const need = needs.get(m.needId),
      resource = resources.get(m.resourceId);
    if (!need || !resource) continue;
    route = focus ? humanRoute(data, need, resource) : [];
    for (const p of route) included.add(p.id);
    add(endpoint(need, route[0]), endpoint(resource, route.at(-1)), { ...m, need, resource }, true);
  }
  if (focus) {
    for (const id of nodes.keys()) if (!included.has(id)) nodes.delete(id);
    for (const [id, e] of links) if (!nodes.has(e.a) || !nodes.has(e.b)) links.delete(id);
    for (const n of nodes.values()) n.links = n.links.filter((e) => links.has(e.id));
  }
  for (const node of nodes.values()) {
    node.facts = node.links.filter((e) => e.facts.length).length;
  }
  const levels = sides.length === 2 ? [
    route.length ? route.map((p) => p.id) : sides.map((s) => s[0]),
    sides.map((s) => s[1]),
    sides.map((s) => s[2]),
  ].filter((level) => level.some((id) => nodes.has(id))) : [];
  return { nodes, edges: [...links.values()], levels };
}

// In a scenario, keep the two parties on opposite sides. The human route
// spans the top, with each organisation and its business unit below.
export function businessLayout(levels, width, height) {
  const assigned = new Map();
  const pad = width < 500 ? Math.max(40, width * 0.19) : width * 0.23;
  const top = levels.length === 1 ? height / 2 - 10 : levels.length === 2 ? height * 0.23 : 46;
  const step = levels.length === 3 ? (height - 108) / 2 : height * 0.48;
  levels.forEach((level, i) => {
    const start = level.length > 2 ? Math.min(pad, Math.max(36, (width - (level.length - 1) * 112) / 2)) : pad;
    level.forEach((id, j) => {
      if (!id || assigned.has(id)) return;
      assigned.set(id, {
        x: start + j * (width - 2 * start) / (level.length - 1),
        y: top + i * step,
        r: width < 500 ? (level.length > 3 ? 15 : 19) : 24,
      });
    });
  });
  return assigned;
}

// Short annotations stay on their own link, away from circular targets and names.
export function linkLabels(edges, positions) {
  return edges.map((e) => {
    const a = positions.get(e.a), b = positions.get(e.b);
    if (!a || !b) return '';
    const text = e.facts[0] || e.suggestions[0]?.matchType;
    if (!text || text === '业务板块') return '';
    const horizontal = Math.abs(a.y - b.y) < 12;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const count = horizontal ? Math.floor((length - a.r - b.r - 28) / 12) : 6;
    if (count < 2 || (!horizontal && length < 104)) return '';
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + (horizontal ? 0 : 9),
      label: short(text, Math.min(8, count)), match: !e.facts.length && !!e.suggestions.length };
  }).filter(Boolean);
}
