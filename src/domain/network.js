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
export const kind = (n) => (n.table === 'companies' ? '公司' : n.row.advisor ? '顾问' : '联系人');
export const caption = (n) => n.row.shortName || display(n.row);
export const initials = (n) =>
  /^[a-z]/i.test(caption(n)) ? caption(n).slice(0, 2).toUpperCase() : [...caption(n)][0];

export function network(data, matches) {
  const nodes = new Map();
  for (const table of ['contacts', 'companies']) {
    for (const row of data[table]) nodes.set(row.id, { id: row.id, row, table, links: [] });
  }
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
  // Unlinked or historical appointments stay in the profile, not the path graph.
  for (const f of data.affiliations) if (f.current === true) add(f.contactId, f.companyId, f.title || '任职');
  for (const r of data.relationships) {
    if (r.kind && !/推断|推测|待核实|候选/.test(r.kind)) add(r.fromId, r.toId, r.kind);
  }
  const needs = new Map(data.needs.map((x) => [x.id, x]));
  const resources = new Map(data.resources.map((x) => [x.id, x]));
  for (const m of matches || []) {
    const need = needs.get(m.needId),
      resource = resources.get(m.resourceId);
    if (need && resource)
      add(need.ownerId, resource.ownerId, { need, resource, restricted: m.restricted }, true);
  }
  for (const node of nodes.values()) {
    node.facts = node.links.filter((e) => e.facts.length).length;
  }
  return { nodes, edges: [...links.values()] };
}
