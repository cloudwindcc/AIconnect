import { availableForMatching, suggestMatches } from './assistant.js';
import { signalContext } from './business.js';
import { requiresReview } from './review.js';
import { today } from './workspace.js';

const rows = (values) => (Array.isArray(values) ? values : []);
const validId = (id) => typeof id === 'string' && !!id.trim();
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const bySignal = (a, b) => compare(JSON.stringify(a), JSON.stringify(b));

// Drop the entire contaminated field, rather than returning a fragment of a
// phone number, account handle or link. Inspect before clipping to display size.
function text(value, length = 80) {
  if (typeof value !== 'string' || value.length > 512) return '';
  const clean = value.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim();
  const compact = clean.replace(/\s/g, '');
  if (
    /[@<>\u0000-\u001f]|:\/\/|www\.|[a-z\d-]+\.[a-z]{2,}(?![a-z])/i.test(compact) ||
    /[微薇].?[信号號]|加微|[加联聯]V|[电電][话話]|[手座][机機]|[邮郵][箱件]|[网網]址|地址|[编編][号號]|[会會][员員](?:ID|号|號)|联系方式|聯絡方式/i.test(compact) ||
    /we-?(?:chat|ixin)|wxid|whatsapp|telegram|linkedin|e-?mail|v信/i.test(compact) ||
    /(?:^|[^a-z])(?:(?:wx|vx|qq|tel|mobile|phone|line|id)(?:[^a-z]|$)|v\s*:)/i.test(clean) ||
    /[a-f\d]{24,}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i.test(clean) ||
    compact.replace(/[^\p{Nd}零〇一二三四五六七八九幺]/gu, '').length >= 7
  ) return '';
  return clean.slice(0, length);
}

function list(...values) {
  const entries = values.flat().map((value) => text(value, 48)).filter(Boolean);
  return [...new Set(entries)].slice(0, 12);
}

function available(row, date) {
  if (!row || row.archived || !availableForMatching(row, date)) return false;
  const consent = [row.shareable, row.shareConsent, row.permission, row.consent];
  if (consent.some((v) => v === false || v === 0 || /^(?:no|false|拒绝|不同意|否)$/i.test(v))) return false;
  const limits = [row.status, row.stage, row.permission, row.consent, row.cadence, row.preference, row.shareConsent].join(' ');
  if (
    /归档|已结束|已结项|未成交|已停用|不联系|不公开|不分享|拒绝|撤回|过期|勿扰|暂停|拒絕|暫停|[冲衝]突|失效|不同意|禁止/.test(limits) ||
    /blocked|conflict|declined|denied|refused|expired|withdrawn|archived|paused|closed|do not contact/i.test(limits)
  ) return false;
  for (const field of ['expires', 'due', 'availableFrom']) {
    const value = row[field];
    if (!value) continue;
    if (
      typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || !new Date(value).toISOString().startsWith(value)
    ) return false;
    if (field === 'availableFrom' ? value > date : value < date) return false;
  }
  return true;
}

function signal(row, date) {
  if (!available(row, date)) return null;
  const name = text(row.name);
  if (!name) return null;
  const tags = list(row.tags);
  return {
    name,
    tags,
    regions: list(row.regions),
    restricted: requiresReview({ name: row.name, tags: row.tags, restricted: row.restricted,
      scenario: row.scenario, matchType: row.matchType, capitalRole: row.capitalRole, capitalStage: row.capitalStage }),
  };
}

// The caller must authorize each selected ID and replace it with a grant-specific
// alias before transmission. No other identifiers or related records leave here.
export function circleCards(data) {
  const date = today();
  const cards = new Map();
  for (const kind of ['contacts', 'companies']) {
    for (const row of rows(data[kind])) {
      if (!available(row, date) || !validId(row.id)) continue;
      const company = kind === 'companies';
      const name = text(row.name) || (company ? text(row.shortName) : '');
      if (!name) continue;
      cards.set(row.id, {
        id: row.id,
        kind,
        name,
        organization: company ? '' : text(row.organization),
        title: company ? '' : text(row.title),
        regions: list(row.regions, row.region, row.city),
        industries: list(row.industries, row.industry),
        capabilities: list(row.capabilities, company ? row.mainBusiness : null),
        needs: [],
        resources: [],
      });
    }
  }
  for (const table of ['needs', 'resources']) {
    for (const row of rows(data[table])) {
      const card = cards.get(row?.ownerId);
      if (!card) continue;
      const item = signal(row, date);
      if (item) card[table].push(item);
    }
  }
  // D1 row order is unspecified. Keep authorization digests stable across reads.
  for (const card of cards.values()) {
    card.needs.sort(bySignal);
    card.resources.sort(bySignal);
  }
  return [...cards.values()].sort((a, b) => compare(a.id, b.id));
}

// Separate passes keep both local-local and remote-remote pairs out of the
// matcher. Namespaced owner IDs prevent alias collisions with imported IDs.
export function circleMatches(localData, cards) {
  const date = today();
  const contacts = [];
  const local = { needs: [], resources: [] };
  const remote = { needs: [], resources: [] };
  for (const row of [...rows(localData.contacts), ...rows(localData.companies)]) {
    if (available(row, date) && validId(row.id))
      contacts.push({ id: 'local:' + row.id, industries: list(row.industries, row.industry) });
  }
  for (const table of ['needs', 'resources']) {
    for (const row of rows(localData[table])) {
      if (!validId(row?.id) || !validId(row.ownerId) || !available(row, date)) continue;
      const { company, unit, invalid } = signalContext(localData, row);
      if (invalid || (company && !available(company, date))) continue;
      local[table].push({ ...row, businessUnit: unit, ownerId: 'local:' + row.ownerId });
    }
  }
  for (const card of rows(cards)) {
    if (!available(card, date) || !validId(card.id)) continue;
    const ownerId = 'remote:' + card.id;
    contacts.push({ id: ownerId, industries: list(card.industries) });
    const declared = new Set(rows(card.resources).map((row) => text(row?.name)));
    const capabilities = list(card.capabilities)
      .filter((name) => !declared.has(name))
      .map((name) => ({ name, tags: [name], regions: card.regions }));
    for (const table of ['needs', 'resources']) {
      const signals = rows(card[table]);
      for (const row of table === 'needs' ? signals : [...signals, ...capabilities]) {
        const item = signal(row, date);
        if (item) remote[table].push({ ...item, ownerId, id: String(remote[table].length), cardId: card.id });
      }
    }
  }
  const results = new Map();
  for (const localTable of ['needs', 'resources']) {
    const forward = localTable === 'needs';
    const external = forward ? remote.resources : remote.needs;
    const matches = suggestMatches({
      contacts,
      companies: [],
      needs: forward ? local.needs : remote.needs,
      resources: forward ? remote.resources : local.resources,
    });
    for (const match of matches) {
      const item = external[forward ? match.resourceId : match.needId];
      const localId = forward ? match.needId : match.resourceId;
      const key = JSON.stringify([item.cardId, localTable, localId]);
      // suggestMatches ranks stronger evidence first; retain one result per pair.
      if (!results.has(key)) results.set(key, {
        cardId: item.cardId, localId, localTable, remoteName: item.name,
        score: match.score, reasons: match.reasons, restricted: match.restricted,
        scenario: match.scenario, matchType: match.matchType,
      });
    }
  }
  return [...results.values()].sort((a, b) => b.score - a.score);
}
