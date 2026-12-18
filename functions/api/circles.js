import { authenticate, authRequired, InputError, readBody, reply, respondError, sameOrigin, verified } from './_gate.js';
import { workspaceStore } from './_tenant.js';
import { hash, randomSecret } from './_sessions.js';
import { circleCards } from '../../src/domain/circle.js';

const owner = 'workspace-owner';
const conflict = () => new InputError('申请或授权已更新，请刷新后重试。', 409);
function field(value, length, optional = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  if ((!optional && !text) || text.length > length || /[\u0000-\u0008\u000b-\u001f]/.test(text))
    throw new InputError('请核对必填项及文字长度。');
  return text;
}
const uuid = () => crypto.randomUUID();
const statusSql = `CASE WHEN g.status IN ('pending','active') AND g.expires_at<=unixepoch()
  THEN 'expired' ELSE g.status END`;
const active = "g.status='active' AND g.expires_at>unixepoch()";
const privateTables = ['contacts', 'companies', 'needs', 'resources'];

function directory(rows) {
  const data = { contacts: [], companies: [], needs: [], resources: [] };
  for (const row of rows)
    if (privateTables.includes(row.collection)) data[row.collection].push(JSON.parse(row.payload));
  return circleCards(data);
}

// Read ONLY selected parties and their signals from the grantor's own tables.
// No grant ever selects a card received from another space, even in a cycle.
const selected = `WITH grants AS (
    SELECT id,provider,scope FROM hub_circle_grants g
    WHERE (requester=?1 OR provider=?1) AND ${active}
  ), allowed AS (
    SELECT g.id AS gid,g.provider,json_extract(j.value,'$.id') AS party
    FROM grants g, json_each(g.scope) j
  )
  SELECT a.gid,r.collection,r.payload FROM allowed a
  JOIN hub_personal_records r ON substr(a.provider,1,5)='user:' AND r.user_id=substr(a.provider,6)
  AND ((r.collection IN ('contacts','companies') AND r.id=a.party)
    OR (r.collection IN ('needs','resources') AND json_extract(r.payload,'$.ownerId')=a.party))
  UNION ALL
  SELECT a.gid,r.collection,r.payload FROM allowed a
  JOIN hub_records r ON a.provider='workspace-owner'
  AND ((r.collection IN ('contacts','companies') AND r.id=a.party)
    OR (r.collection IN ('needs','resources') AND json_extract(r.payload,'$.ownerId')=a.party))`;

// Use one consistent read for grants, scoped rows, and messages. Activity is also
// checked directly inside each write, including after async hashing/validation.
async function overview(db, space) {
  const [profile, grants, records, intros] = await db.batch([
    db.prepare('SELECT name,code FROM hub_circle_profiles WHERE space=?').bind(space),
    db.prepare(`SELECT g.*, ${statusSql} AS effective, p.name,p.code,
      CASE WHEN g.provider='workspace-owner' THEN (SELECT coalesce(max(revision),0) FROM hub_revisions)
        ELSE (SELECT coalesce(max(revision),0) FROM hub_personal_revisions WHERE user_id=substr(g.provider,6))
      END AS revision
      FROM hub_circle_grants g JOIN hub_circle_profiles p
      ON p.space=CASE WHEN g.provider=?1 THEN g.requester ELSE g.provider END
      WHERE g.requester=?1 OR g.provider=?1 ORDER BY g.created_at DESC,g.rowid DESC`).bind(space),
    db.prepare(selected).bind(space),
    db.prepare(`SELECT i.* FROM hub_circle_intros i JOIN hub_circle_grants g ON g.id=i.grant_id
      WHERE (g.requester=?1 OR g.provider=?1) AND ${active} ORDER BY i.created_at DESC,i.rowid DESC`).bind(space),
  ]);
  const state = { profile: profile.results[0] || null, incoming: [], outgoing: [], cards: [], introductions: [] };
  const sources = new Map(), valid = new Map(), revisions = new Map();
  for (const row of records.results) {
    if (!sources.has(row.gid)) sources.set(row.gid, []);
    sources.get(row.gid).push(row);
  }
  for (const g of grants.results) {
    const incoming = g.provider === space;
    const view = {
      id: g.id, otherName: g.name, otherCode: g.code, purpose: g.purpose, status: g.effective,
      createdAt: g.created_at, expiresAt: g.expires_at, count: 0,
    };
    if (incoming) {
      view.sharedNames = [];
      state.incoming.push(view);
    } else {
      view.anchorId = g.anchor_id;
      state.outgoing.push(view);
    }
    if (g.effective !== 'active') continue;
    revisions.set(g.id, g.revision);
    const available = new Map(directory(sources.get(g.id) || []).map((c) => [c.id, c]));
    for (const item of JSON.parse(g.scope)) {
      const card = available.get(item.id);
      // Changed, expired, or withdrawn business information needs fresh review.
      if (!card || await hash(JSON.stringify(card)) !== item.digest) continue;
      view.count++;
      valid.set(item.alias, { view, incoming, name: card.name });
      if (incoming) view.sharedNames.push(card.name);
      else state.cards.push({ ...card, id: item.alias, grantId: g.id });
    }
  }
  for (const i of intros.results) {
    const card = valid.get(i.card_id);
    if (!card || card.view.id !== i.grant_id) continue;
    state.introductions.push({
      id: i.id, grantId: i.grant_id, cardId: i.card_id, cardName: card.name,
      direction: card.incoming ? 'incoming' : 'outgoing', otherName: card.view.otherName,
      reason: i.reason, reply: i.reply, status: i.status, createdAt: i.created_at,
    });
  }
  return { state, revisions };
}

async function profile(db, space, name) {
  const present = await db.prepare('SELECT name FROM hub_circle_profiles WHERE space=?').bind(space).first();
  if (present) {
    if (name && field(name, 50) !== present.name) throw new InputError('该空间已有对接名称。', 409);
    return;
  }
  const result = await db.prepare(`INSERT INTO hub_circle_profiles(space,name,code)
    VALUES (?,?,?) ON CONFLICT DO NOTHING RETURNING code`)
    .bind(space, field(name, 50), randomSecret(12)).first();
  if (!result) throw conflict();
}

async function apply(db, space, store, body) {
  const code = field(body.code, 32).toLowerCase();
  const purpose = field(body.purpose, 300);
  const anchor = field(body.anchorId, 200, true);
  const provider = await db.prepare('SELECT space FROM hub_circle_profiles WHERE code=?').bind(code).first();
  if (!provider || provider.space === space) throw new InputError('请核对对方的对接码，不能申请自己的空间。');
  if (anchor) {
    const { results } = await store.snapshot({ includeInquiries: false }).all();
    if (!directory(results).some((card) => card.id === anchor))
      throw new InputError('关联档案不存在或已暂停对接。');
  }
  await profile(db, space, body.name);
  const [, result] = await db.batch([
    db.prepare(`UPDATE hub_circle_grants SET status='expired',scope='[]'
      WHERE requester=? AND provider=? AND status IN ('pending','active') AND expires_at<=unixepoch()`)
      .bind(space, provider.space),
    db.prepare(`INSERT INTO hub_circle_grants(id,requester,provider,purpose,anchor_id)
      VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id`)
      .bind(uuid(), space, provider.space, purpose, anchor),
  ]);
  if (!result.results.length) throw new InputError('该空间已有待审批申请或有效授权。', 409);
}

async function review(db, space, store, body) {
  const id = field(body.id, 40);
  const editing = ['edit-preview', 'adjust'].includes(body.action);
  const expected = editing ? 'active' : 'pending';
  const [grant, rows] = await db.batch([
    db.prepare(`SELECT scope FROM hub_circle_grants WHERE id=? AND provider=?
      AND status=? AND expires_at>unixepoch()`).bind(id, space, expected),
    store.snapshot({ includeInquiries: false }),
  ]);
  if (!grant.results.length) throw conflict();
  const version = rows.results.find((r) => r.collection === 'revision').payload;
  const cards = directory(rows.results);
  const prior = grant.results[0].scope;
  const previous = new Map(JSON.parse(prior).map((item) => [item.id, item]));
  const revision = await hash(JSON.stringify([id, version, expected, prior, cards]));
  if (body.action === 'preview' || body.action === 'edit-preview') {
    const selected = [];
    for (const card of cards) {
      const item = previous.get(card.id);
      if (item && item.digest === await hash(JSON.stringify(card))) selected.push(card.id);
    }
    return { cards, revision, selected };
  }
  if (revision !== body.revision) throw new InputError('授权预览已变化，请重新选择。', 409);
  const { ids, days } = body;
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || new Set(ids).size !== ids.length ||
      (!editing && ![30,90,180].includes(days))) throw new InputError('请选择 1 至 200 张档案和有效期限。');
  const choices = new Map(cards.map((card) => [card.id, card]));
  const scope = [];
  for (const key of ids) {
    if (!choices.has(key)) throw new InputError('只能选择预览中可分享的档案。', 403);
    const digest = await hash(JSON.stringify(choices.get(key)));
    const old = previous.get(key);
    scope.push(old?.digest === digest ? old : { id: key, alias: uuid(), digest });
  }
  const current = space === owner ? 'SELECT coalesce(max(revision),0) FROM hub_revisions'
    : 'SELECT coalesce(max(revision),0) FROM hub_personal_revisions WHERE user_id=substr(?4,6)';
  const row = await db.prepare(`UPDATE hub_circle_grants SET status='active',scope=?1,
      expires_at=CASE WHEN status='pending' THEN unixepoch()+?2 ELSE expires_at END
    WHERE id=?3 AND provider=?4 AND status=?6 AND scope=?7 AND expires_at>unixepoch()
      AND (${current})=?5 RETURNING id`)
    .bind(JSON.stringify(scope), editing ? 0 : days * 86400, id, space, version, expected, prior).first();
  if (!row) throw conflict();
}

async function endGrant(db, space, body) {
  const [status, rule] = {
    decline: ['declined', "provider=?1 AND status='pending'"],
    withdraw: ['withdrawn', "requester=?1 AND status='pending'"],
    revoke: ['revoked', "(provider=?1 OR requester=?1) AND status='active'"],
  }[body.action];
  const result = await db.prepare(`UPDATE hub_circle_grants SET status=?2, scope='[]'
    WHERE ${rule} AND id=?3 AND expires_at>unixepoch() RETURNING id`)
    .bind(space, status, field(body.id, 40)).first();
  if (!result) throw conflict();
}

async function introduction(db, space, body) {
  const { state, revisions } = await overview(db, space);
  const revisionGuard = `CASE WHEN g.provider='workspace-owner' THEN (SELECT coalesce(max(revision),0) FROM hub_revisions)
    ELSE (SELECT coalesce(max(revision),0) FROM hub_personal_revisions WHERE user_id=substr(g.provider,6)) END`;
  if (body.action === 'introduce') {
    const card = state.cards.find((c) => c.grantId === body.grantId && c.id === body.cardId);
    if (!card) throw conflict();
    const result = await db.prepare(`INSERT INTO hub_circle_intros(id,grant_id,card_id,reason)
      SELECT ?,g.id,?,? FROM hub_circle_grants g WHERE g.id=? AND g.requester=? AND ${active}
        AND (${revisionGuard})=? ON CONFLICT DO NOTHING RETURNING id`)
      .bind(uuid(), card.id, field(body.reason, 300), card.grantId, space, revisions.get(card.grantId)).first();
    if (!result) throw new InputError('申请已提交或授权已变更，请刷新查看。', 409);
  } else {
    const intro = state.introductions.find((i) => i.id === body.id && i.direction === 'incoming');
    if (!intro || typeof body.accept !== 'boolean') throw conflict();
    const row = await db.prepare(`UPDATE hub_circle_intros SET status=?, reply=?
      WHERE id=? AND status='pending' AND grant_id IN
        (SELECT g.id FROM hub_circle_grants g WHERE g.provider=? AND ${active} AND (${revisionGuard})=?)
      RETURNING id`).bind(body.accept ? 'accepted' : 'declined', field(body.reply, 300, true),
      intro.id, space, revisions.get(intro.grantId)).first();
    if (!row) throw conflict();
  }
}

export async function onRequest({ request, env, data }) {
  if (!sameOrigin(request)) return reply({ error: '不接受跨站请求' }, 403);
  const actor = data?.[verified] || await authenticate(request, env);
  if (!actor) return authRequired();
  try {
    const store = workspaceStore(env, actor);
    const space = actor.startsWith('user:') ? actor : owner;
    const db = env.DB;
    if (request.method === 'GET') {
      if (new URL(request.url).searchParams.has('profile')) {
        const current = await db.prepare('SELECT name,code FROM hub_circle_profiles WHERE space=?').bind(space).first();
        return reply({ profile: current || null });
      }
      if (new URL(request.url).searchParams.has('summary')) {
        const counts = await db.prepare(`SELECT count(*) AS pending FROM hub_circle_grants
          WHERE provider=? AND status='pending' AND expires_at>unixepoch()`).bind(space).first();
        return reply(counts);
      }
      return reply((await overview(db, space)).state);
    }
    if (request.method !== 'POST') return reply({ error: '请求方式不支持' }, 405);
    const body = await readBody(request, 180000);
    switch (body.action) {
      case 'profile':
        await profile(db, space, field(body.name, 50));
        break;
      case 'apply':
        await apply(db, space, store, body);
        break;
      case 'preview':
      case 'edit-preview':
      case 'adjust':
      case 'approve': {
        const result = await review(db, space, store, body);
        if (result) return reply(result);
        break;
      }
      case 'decline':
      case 'withdraw':
      case 'revoke':
        await endGrant(db, space, body);
        break;
      case 'introduce':
      case 'reply':
        await introduction(db, space, body);
        break;
      default: throw new InputError('未知的对接操作');
    }
    return reply({ ok: true });
  } catch (error) {
    return respondError(error);
  }
}
