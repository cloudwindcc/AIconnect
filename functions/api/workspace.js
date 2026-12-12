import {
  authenticate,
  authRequired,
  InputError,
  readBody,
  reply,
  respondError,
  sameOrigin,
  verified,
} from './_gate.js';
import { requiresReview } from '../../src/domain/review.js';

const parties = ['contacts', 'companies'];
const collections = [
  ...parties,
  'affiliations',
  'relationships',
  'needs',
  'resources',
  'tasks',
  'interactions',
  'introductions',
  'deals',
  'engagements',
  'milestones',
  'payments',
  'costs',
  'matches',
  'inquiries',
];

// Read the data and revision in the same SQLite snapshot. Public inquiries are
// append-only, carry server-generated IDs and cannot change existing records.
const snapshotSQL = `
  SELECT 'revision' AS collection, COALESCE(MAX(revision),0) AS payload FROM hub_revisions
  UNION ALL SELECT collection,payload FROM hub_records
  UNION ALL SELECT 'inquiries',payload FROM hub_inquiries`;

function unpack(rows) {
  const data = Object.fromEntries(collections.map((name) => [name, []]));
  let revision = 0;
  for (const { collection, payload } of rows) {
    if (collection === 'revision') revision = Number(payload);
    else if (Object.hasOwn(data, collection)) data[collection].push(JSON.parse(payload));
  }
  return { data, revision };
}

const references = {
  affiliations: { contactId: ['contacts'], companyId: ['companies'] },
  relationships: { fromId: parties, toId: parties },
  needs: { ownerId: parties },
  resources: { ownerId: parties },
  tasks: { ownerId: parties, dealId: ['deals'] },
  interactions: { ownerId: parties, dealId: ['deals'] },
  deals: { ownerId: parties, needId: ['needs'], resourceId: ['resources'] },
  introductions: { dealId: ['deals'], fromId: parties, toId: parties },
  engagements: { dealId: ['deals'] },
  milestones: { engagementId: ['engagements'] },
  payments: { engagementId: ['engagements'] },
  costs: { engagementId: ['engagements'] },
  matches: { needId: ['needs'], resourceId: ['resources'] },
};
const requiredLinks = {
  affiliations: ['contactId'],
  relationships: ['fromId', 'toId'],
  introductions: ['fromId', 'toId'],
  engagements: ['dealId'],
  milestones: ['engagementId'],
  payments: ['engagementId'],
  costs: ['engagementId'],
  matches: ['needId', 'resourceId'],
};

const feeTables = ['milestones', 'payments', 'costs'];

function validateFees(index) {
  for (const table of feeTables) {
    for (const record of index[table].values()) {
      const engagement = index.engagements.get(record.engagementId);
      if (
        !engagement ||
        !/^[A-Z]{3}$/.test(engagement.currency || '') ||
        record.currency !== engagement.currency
      ) {
        throw new InputError('交付、收支与所属委托的币种必须一致');
      }
    }
  }
}

function validateIntroduction(record, previous, index) {
  if (!['可以安排', '已引荐', '已会谈'].includes(record.status)) return;
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const partiesAvailable = [record.fromId, record.toId].every((id) => {
    const party = index.contacts.get(id) || index.companies.get(id);
    return party && !party.noContact && party.cadence !== '暂停' && !party.archived;
  });
  const consent = (r) =>
    r.left === '同意' &&
    r.right === '同意' &&
    typeof r.scope === 'string' &&
    r.scope.trim() &&
    /^\d{4}-\d{2}-\d{2}$/.test(r.expires) &&
    Number.isFinite(Date.parse(r.expires)) &&
    new Date(r.expires).toISOString().startsWith(r.expires);
  const evidence = previous?.authorization || record.authorization;
  const history =
    evidence &&
    evidence.fromId === record.fromId &&
    evidence.toId === record.toId &&
    consent(evidence) &&
    /^\d{4}-\d{2}-\d{2}$/.test(evidence.date) &&
    evidence.date <= evidence.expires &&
    evidence.date <= today;
  // A completed introduction may outlive its consent. Keep a dated receipt
  // even when current consent is later withdrawn. It cannot authorize reuse.
  if (history && record.status !== '可以安排') {
    record.authorization = evidence;
    return;
  }
  if (!partiesAvailable || !consent(record) || record.expires < today) {
    throw new InputError('请先核对双方授权、披露范围、有效期与联系偏好');
  }
  if (record.status !== '可以安排') {
    const { fromId, toId, left, right, scope, expires } = record;
    record.authorization = { fromId, toId, left, right, scope, expires, date: today };
  }
}

function validateChanges(changes, data) {
  if (!Array.isArray(changes) || !changes.length || changes.length > 10000) {
    throw new InputError('每次提交需包含 1 至 10000 条记录');
  }
  const index = Object.fromEntries(
    collections.map((table) => [table, new Map(data[table].map((r) => [r.id, r]))]),
  );
  const previousIntroductions = new Map(index.introductions);
  const keys = new Set();
  for (const change of changes) {
    const { table, record } = change || {};
    const id = record?.id;
    if (
      !collections.includes(table) ||
      typeof id !== 'string' ||
      !id.trim() ||
      id.length > 200 ||
      /[\x00-\x1f]/.test(id) ||
      ['__proto__', 'constructor', 'prototype'].includes(id)
    ) {
      throw new InputError('无效的记录类别或标识');
    }
    if (['__proto__', 'constructor', 'prototype'].some((k) => Object.hasOwn(record, k))) {
      throw new InputError('无效的记录字段');
    }
    const key = table + '/' + id;
    if (keys.has(key)) throw new InputError('同一次提交中存在重复的记录标识');
    if (parties.includes(table) && parties.some((t) => t !== table && index[t].has(id))) {
      throw new InputError('联系人与公司的标识不能重复');
    }
    if (record.archived != null && typeof record.archived !== 'boolean')
      throw new InputError('无效的归档标记');
    keys.add(key);
    index[table].set(id, record);
  }
  for (const { table, record } of changes) {
    for (const [field, targets] of Object.entries(references[table] || {})) {
      const value = record[field];
      if ((value == null || value === '') && !requiredLinks[table]?.includes(field)) continue;
      if (!targets.some((target) => index[target].has(value))) {
        throw new InputError(table + ' 中的 ' + field + ' 缺少关联记录');
      }
    }
    if (['relationships', 'introductions'].includes(table) && record.fromId === record.toId) {
      throw new InputError('双方不能是同一对象');
    }
    if (table === 'introductions') validateIntroduction(record, previousIntroductions.get(record.id), index);
    const project = table === 'deals' ? record : index.deals.get(record.dealId);
    const progressing =
      (table === 'deals' && !['确认需求', '核实资源', '暂停', '未成交'].includes(record.stage)) ||
      table === 'engagements' ||
      (table === 'introductions' &&
        ['可以安排', '已引荐', '已会谈'].includes(record.status) &&
        !previousIntroductions.get(record.id)?.authorization);
    if (
      project &&
      progressing &&
      !record.archived &&
      requiresReview(index.needs.get(project.needId), index.resources.get(project.resourceId), project) &&
      !(
        project.reviewed === true &&
        typeof project.reviewEvidence === 'string' &&
        project.reviewEvidence.trim()
      )
    ) {
      throw new InputError('请先在项目中记录合规复核依据和允许范围，确认可开展后再推进。');
    }
    if (feeTables.includes(table)) record.currency ||= index.engagements.get(record.engagementId).currency;
    if (
      (feeTables.includes(table) || table === 'engagements') &&
      (!Number.isFinite(record.amount) || record.amount <= 0 || !/^[A-Z]{3}$/.test(record.currency || ''))
    ) {
      throw new InputError('收费记录需要有效的正数金额和币种');
    }
    if (table === 'payments' && !['回款', '退款'].includes(record.kind))
      throw new InputError('请指定回款或退款');
    if (table === 'costs' && !['分成', '直接成本'].includes(record.kind))
      throw new InputError('请指定成本类型');
  }
  validateFees(index);
}

const saveSQL = `
  INSERT INTO hub_records (collection,id,payload,revision)
  SELECT json_extract(value,'$.table'),json_extract(value,'$.record.id'),json_extract(value,'$.record'),?
  FROM json_each(?) WHERE 1
  ON CONFLICT(collection,id) DO UPDATE SET payload=excluded.payload,revision=excluded.revision`;
const saveInquiriesSQL = `
  INSERT INTO hub_inquiries (id,payload)
  SELECT json_extract(value,'$.record.id'),json_extract(value,'$.record')
  FROM json_each(?) WHERE 1
  ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`;

const conflict = () =>
  reply({ error: '其他窗口已修改数据，请刷新后再提交。', code: 'revision_conflict' }, 409);

export async function onRequest(context) {
  const { request, env, data } = context;
  if (!sameOrigin(request)) return reply({ error: '不接受跨站请求' }, 403);
  const actor = data?.[verified] || (await authenticate(request, env));
  if (!actor) return authRequired();
  if (!['GET', 'POST'].includes(request.method)) return reply({ error: '仅支持读取或提交' }, 405);
  try {
    const db = env.DB;
    const snapshot = unpack((await db.prepare(snapshotSQL).all()).results);
    if (request.method === 'GET') return reply(snapshot);
    const { revision, changes } = await readBody(request, 1_800_000);
    if (revision !== snapshot.revision) return conflict();
    validateChanges(changes, snapshot.data);
    // The revision's PRIMARY KEY rejects simultaneous writers even when both
    // initially read the same version. batch rolls back every row on error.
    const nextRevision = revision + 1;
    const batch = [
      db
        .prepare('INSERT INTO hub_revisions (revision,actor,changed_count) VALUES (?,?,?)')
        .bind(nextRevision, actor, changes.length),
    ];
    const records = changes.filter((c) => c.table !== 'inquiries');
    const inquiries = changes.filter((c) => c.table === 'inquiries');
    if (records.length) batch.push(db.prepare(saveSQL).bind(nextRevision, JSON.stringify(records)));
    if (inquiries.length) batch.push(db.prepare(saveInquiriesSQL).bind(JSON.stringify(inquiries)));
    batch.push(db.prepare(snapshotSQL));
    try {
      const results = await db.batch(batch);
      return reply(unpack(results.at(-1).results));
    } catch (error) {
      const existing = await db
        .prepare('SELECT revision FROM hub_revisions WHERE revision=?')
        .bind(nextRevision)
        .first();
      if (existing) return conflict();
      throw error;
    }
  } catch (error) {
    return respondError(error);
  }
}
