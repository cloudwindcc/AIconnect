import { display, today } from './workspace.js';

const live = (rows) => (rows || []).filter((r) => r && !r.archived);
const text = (s) => typeof s === 'string' ? s.trim() : '';
const unique = (values) => [...new Set(values.map(text).filter(Boolean))];

export const reachable = (p) => !p.archived && !p.noContact && !p.doNotContact &&
  !p.blocked && !p.conflict && p.consent !== false && p.cadence !== '暂停' &&
  !/拒绝|撤回|撤销|失效|暂停|勿扰|禁止|冲突|不同意/.test([p.status, p.permission, p.consent].join(' '));

export function recordedRelation(row) {
  return !!text(row.kind) && reachable(row) && row.fromConsent !== false && row.toConsent !== false &&
    (!row.expires || row.expires >= today()) &&
    !/推断|推测|待核实|待确认|候选|拒绝|撤回|撤销|失效|暂停|勿扰|禁止|冲突|疑似|不同意/.test(
      [row.kind, row.status, row.permission, row.consent, row.fromConsent, row.toConsent].join(' '));
}

// Resolve a signal through formal, current appointments only. Never infer an
// employer from a free-text biography, nor a business unit from an industry.
export function signalContext(data, row) {
  const companies = live(data.companies);
  const owner = companies.find((c) => c.id === row.ownerId);
  const jobs = live(data.affiliations).filter((a) =>
    a.current === true && a.companyId && a.contactId === row.ownerId);
  const ids = [...new Set(jobs.map((a) => a.companyId))];
  const id = owner?.id || row.companyId || (ids.length === 1 ? ids[0] : '');
  const company = owner || companies.find((c) => c.id === id) || null;
  const invalid = !!row.companyId && Array.isArray(data.affiliations) &&
    (!company || (owner ? row.companyId !== owner.id : !ids.includes(row.companyId)));
  const jobUnits = unique(jobs.filter((a) => a.companyId === id).map((a) => a.businessUnit));
  const explicit = text(row.businessUnit);
  const unit = explicit || (company && jobUnits.length === 1 ? jobUnits[0] : '');
  return { company: invalid ? null : company, unit, invalid, fromJob: !explicit && !!unit, ambiguous: !id && ids.length > 1 };
}

// A tab is forbidden in stored party IDs. Qualify identical unit names by company.
export const unitId = (companyId, name) => 'unit:\t' + JSON.stringify([companyId, name]);

export function unitDirectory(data) {
  const units = new Map();
  const companies = new Map(live(data.companies).map((c) => [c.id, c]));
  function ensure(companyId, raw) {
    const name = text(raw);
    const company = companies.get(companyId);
    if (!name || !company) return;
    const id = unitId(companyId, name);
    if (!units.has(id)) units.set(id, {
      id, name, companyId, organization: display(company), needs: [], resources: [], contacts: new Set(),
    });
    return units.get(id);
  }
  for (const c of companies.values()) {
    if (Array.isArray(c.businessUnits)) for (const name of c.businessUnits) ensure(c.id, name);
  }
  const people = new Set(live(data.contacts).map((p) => p.id));
  for (const a of live(data.affiliations)) {
    if (a.current === true && people.has(a.contactId)) ensure(a.companyId, a.businessUnit)?.contacts.add(a.contactId);
  }
  for (const table of ['needs', 'resources']) {
    for (const row of live(data[table])) {
      if (!companies.has(row.ownerId) && !people.has(row.ownerId)) continue;
      const { company, unit } = signalContext(data, row);
      const record = ensure(company?.id, unit);
      if (!record) continue;
      record[table].push(row);
      if (people.has(row.ownerId)) record.contacts.add(row.ownerId);
    }
  }
  return units;
}

export function signalPeople(data, row) {
  const eligible = live(data.contacts).filter(reachable);
  const { company, unit, invalid } = signalContext(data, row);
  if (invalid) return [];
  if (!company || company.id !== row.ownerId) return eligible.filter((p) => p.id === row.ownerId);
  const jobs = live(data.affiliations).filter((a) => a.current === true && a.companyId === company.id && reachable(a));
  const specific = jobs.filter((a) => unit && text(a.businessUnit) === unit);
  const ids = new Set((specific.length ? specific : jobs.filter((a) => !unit || !text(a.businessUnit))).map((a) => a.contactId));
  return eligible.filter((p) => ids.has(p.id));
}

// A shared employer or a suggested deal cannot stand in for a human relationship.
export function humanRoute(data, need, resource) {
  return routeFinder(data)(need, resource);
}

// Cache the adjacency list and eligible contacts only for the current computation.
export function routeFinder(data) {
  const owners = new Map();
  function representatives(row) {
    if (!owners.has(row)) owners.set(row, signalPeople(data, row));
    return owners.get(row);
  }
  const people = new Map(live(data.contacts).filter(reachable).map((p) => [p.id, p]));
  const edges = new Map();
  function add(id, peer) {
    if (!edges.has(id)) edges.set(id, []);
    edges.get(id).push(peer);
  }
  for (const r of live(data.relationships)) {
    if (!recordedRelation(r) || !people.has(r.fromId) || !people.has(r.toId)) continue;
    add(r.fromId, r.toId);
    add(r.toId, r.fromId);
  }
  return (need, resource) => {
    if (!edges.size) return [];
    const starts = representatives(need), ends = new Set(representatives(resource).map((p) => p.id));
    if (!starts.length || !ends.size) return [];
    const queue = starts.map((p) => [p.id]);
    const seen = new Set(starts.map((p) => p.id));
    for (const path of queue) {
      const id = path.at(-1);
      if (path.length > 1 && ends.has(id)) return path.map((key) => people.get(key));
      if (path.length >= 5) continue;
      for (const next of edges.get(id) || []) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push([...path, next]);
      }
    }
    return [];
  };
}
