import { active, display, today, review, labels } from '../../src/domain/workspace.js';
import { availableForMatching, search, suggestMatches } from '../../src/domain/assistant.js';
import { recordedRelation, signalContext, signalPeople } from '../../src/domain/business.js';
import { scenarios, matchTypes } from '../../src/domain/business-fields.js';
import { requiresReview } from '../../src/domain/review.js';
import { InputError } from './_gate.js';

export const cleanText = (v, max = 160) =>
  (typeof v === 'string' ? v : '')
    .replace(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi, '[邮箱]')
    .replace(/https?:\/\/[^\s，。]+/gi, '[网址]')
    .replace(/\b[a-f\d]{32,}\b/gi, '[密钥]')
    .replace(/(?:\+?\d[\s()-]*){10,}/g, '[号码]')
    .replace(/\b[2-9]\d{3}[ -]?\d{4}\b/g, '[号码]')
    .replace(/(?:微信号?|微訊號|we[- ]?chat|wxid)\s*[:：]\s*[a-z\d._-]+/gi, '[联系方式]')
    .replace(/[\u0000-\u001f]/g, ' ')
    .trim()
    .slice(0, max);

const visible = (r) =>
  r &&
  availableForMatching(r, today()) &&
  !/已关闭|完成|暂停|未成交|已结项|拒绝|撤回|撤销|失效|过期/.test(r.status || r.stage || '');
const signalFields = ['tags', 'regions', 'status', 'scenario', 'matchType', 'capitalRole', 'capitalStage'];
const fields = {
  contacts: ['title', 'organization', 'regions', 'industries', 'capabilities'],
  companies: ['region', 'city', 'industry', 'mainBusiness', 'businessUnits', 'stage'],
  needs: [...signalFields, 'stage', 'due'],
  resources: [...signalFields, 'availableFrom', 'expires'],
  tasks: ['due', 'promise', 'status'],
  deals: ['stage', 'nextStep'],
};
// display() falls back to a database ID for unnamed records. Never send this fallback.
const labelFor = (r, max = 60) => cleanText(display({ ...r, id: '' }), max) || '未具名';
function select(record, table) {
  const row = {};
  for (const key of fields[table]) {
    const value = record[key];
    const str = Array.isArray(value)
      ? value
          .slice(0, 8)
          .filter((x) => typeof x === 'string')
          .join('、')
      : value;
    const val = typeof str === 'number' || typeof str === 'boolean' ? str : cleanText(str, 110);
    if (val !== '' && val != null) row[key] = val;
  }
  return row;
}

// The model sees a short allowlist projection. Database IDs, source text, private notes,
// contact fields, intake forms, payment records and hidden records are never serialized.
export function evidenceFor(raw, request) {
  const { mode, question, id, table } = request;
  const data = active(raw);
  const directory = { contacts: data.contacts.filter(visible), companies: data.companies.filter(visible) };
  const people = new Map([...directory.contacts, ...directory.companies].map((r) => [r.id, r]));
  const contacts = new Set(directory.contacts.map((r) => r.id));
  const current = data.affiliations.filter(
    (a) => a.current === true && visible(a) && contacts.has(a.contactId) && people.has(a.companyId),
  );
  const recorded = data.relationships.filter((edge) => visible(edge) && recordedRelation(edge));
  directory.affiliations = current;
  const contexts = new Map();
  const candidates = new Map();
  for (const key of Object.keys(fields)) {
    for (const r of data[key]) {
      if (!visible(r) || (r.ownerId && !people.has(r.ownerId))) continue;
      if (key === 'needs' || key === 'resources') {
        // Filtering a hidden appointment must not turn ambiguous ownership into a fact.
        const full = signalContext(data, r);
        const context = signalContext(directory, r);
        if (full.invalid || context.invalid || full.company?.id !== context.company?.id) continue;
        contexts.set(r, context);
      }
      candidates.set(key + '/' + r.id, { record: r, table: key });
    }
  }
  const sources = [],
    facts = [],
    seen = new Map();
  const add = (key, r) => {
    if (!r || !candidates.has(key + '/' + r.id)) return;
    const k = key + '/' + r.id;
    if (seen.has(k)) return seen.get(k);
    if (sources.length >= 24) return;
    const ref = 'E' + (sources.length + 1);
    const ownerId = ['contacts', 'companies'].includes(key) ? r.id : r.ownerId;
    const owner = people.get(ownerId);
    const label = labelFor(r, 130);
    const restricted =
      key === 'needs'
        ? requiresReview(r)
        : key === 'resources'
          ? requiresReview(null, r)
          : key === 'deals'
            ? requiresReview(
                data.needs.find((n) => n.id === r.needId),
                data.resources.find((s) => s.id === r.resourceId),
                r,
              )
            : requiresReview(null, null, { name: label });
    const fact = { ref, 类型: labels[key], 事项: label, ...select(r, key) };
    if (owner && owner !== r) fact.归属 = labelFor(owner);
    const context = contexts.get(r);
    if (context) {
      fact.关联机构 = context.company ? labelFor(context.company) : '待确认';
      fact.业务板块 = cleanText(context.unit, 70) || '待确认';
    }
    if (key === 'contacts') {
      fact.现任机构 = current.filter((a) => a.contactId === r.id).slice(0, 3).map((job) => ({
        机构: labelFor(people.get(job.companyId)),
        板块: cleanText(job.businessUnit, 70) || '待确认',
      }));
    }
    const recipients = signalPeople(directory, context ? r : { ownerId }).slice(0, 3).map((p) => p.id);
    if (context) contexts.set(r, { ...context, recipients });
    if (recipients.length && !contacts.has(ownerId))
      fact.机构联系人 = recipients.map((id) => labelFor(people.get(id)));
    if (restricted) fact.限制 = '仅限合规复核';
    facts.push(fact);
    sources.push({ ref, table: key, id: r.id, ownerId, label, restricted });
    seen.set(k, ref);
    return ref;
  };
  const pairings = [];
  const pairs = suggestMatches(data);
  const addPair = (m) => {
    const need = data.needs.find((r) => r.id === m.needId),
      resource = data.resources.find((r) => r.id === m.resourceId);
    if (!contexts.has(need) || !contexts.has(resource)) return;
    const a = add('needs', need),
      b = add('resources', resource);
    if (!a || !b) return;
    // Only connect the selected parties' visible people. Never send the graph,
    // intermediaries, relationship notes, or inferred introduction paths.
    const left = contexts.get(need).recipients;
    const right = contexts.get(resource).recipients;
    const direct = recorded.filter(({ fromId, toId }) =>
      fromId !== toId && ((left.includes(fromId) && right.includes(toId)) ||
        (left.includes(toId) && right.includes(fromId))),
    ).slice(0, 3).map((edge) => [labelFor(people.get(edge.fromId)), labelFor(people.get(edge.toId))]);
    if (m.restricted) {
      for (const ref of [a, b]) {
        sources.find((s) => s.ref === ref).restricted = true;
        facts.find((f) => f.ref === ref).限制 = '仅限合规复核';
      }
    }
    pairings.push({
      需求: a, 资源: b, 场景: m.scenario, 匹配类型: m.matchType,
      验证目标: cleanText(m.outcome), 已记录的直接人际关系: direct,
      状态: m.restricted ? '候选，仅限合规复核' : '候选，未确认合作',
    });
  };
  const relatedTo = (r, ids) => ids.has(r.ownerId) || ids.has(contexts.get(r)?.company?.id);
  const related = (ids) => {
    for (const k of ['tasks', 'needs', 'resources', 'deals']) {
      for (const r of data[k].filter((x) => relatedTo(x, ids))) add(k, r);
    }
  };
  if (mode === 'match') {
    const match = pairs.find((m) => m.id === id);
    if (!match) throw new InputError('此匹配已不适用，请刷新后重试。', 409);
    addPair(match);
  } else if (mode === 'profile') {
    const target = candidates.get(table + '/' + id);
    if (!target) throw new InputError('该档案已暂停联系或不可用于分析。', 422);
    add(table, target.record);
    const ids = new Set([id]);
    for (const a of current) if (a.contactId === id) ids.add(a.companyId);
    const owned = new Set(
      [...contexts.keys()].filter((x) => relatedTo(x, ids)).map((r) => r.id),
    );
    pairs
      .filter((m) => owned.has(m.needId) || owned.has(m.resourceId))
      .slice(0, 4)
      .forEach(addPair);
    for (const pid of ids) add(contacts.has(pid) ? 'contacts' : 'companies', people.get(pid));
    related(ids);
  } else if (mode === 'priority') {
    const pending = data.tasks
      .filter(visible)
      .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    pending.slice(0, 5).forEach((t) => add('tasks', t));
    data.deals
      .filter(visible)
      .slice(0, 3)
      .forEach((d) => add('deals', d));
    pairs
      .filter((m) => !m.restricted)
      .slice(0, 8)
      .forEach(addPair);
    if (!facts.length) data.needs.slice(0, 6).forEach((n) => add('needs', n));
  } else {
    const hits = search(data, question)
      .filter((x) => candidates.has(x.table + '/' + x.record.id))
      .slice(0, 10);
    const tasksOnly = /待办|承诺|答应|未兑现|逾期/.test(question);
    if (tasksOnly) {
      const pending = hits.filter(
        (x) => x.table === 'tasks' && (!/承诺|答应|兑现/.test(question) || x.record.promise),
      );
      for (const task of pending) add('tasks', task.record);
      return { sources, context: { 记录: facts } };
    }
    const ignored =
      /^(资源|人脉|需求|企业|公司|行业|项目|机会|合作|相关|关于|可以|如何|验证|哪些|一个|最近|我们|帮我|分析|情况|什么|业务|关系|人员|顾问|确认|是否|推荐|有什么|联系|认识|需要|提供|看看|可能|有没有|那些|能够|联系人|方面|比较|合适|帮助|找人|最好|目前|谁有|哪些人|怎样|服务|市场|问题|优先|值得|推进|今天)$/;
    const tokens = [...new Intl.Segmenter('zh', { granularity: 'word' }).segment(question.toLowerCase())]
      .filter((t) => t.isWordLike && t.segment.length >= 2 && !ignored.test(t.segment))
      .map((t) => t.segment);
    const scenes = scenarios.filter((s) => question.includes(s));
    const types = matchTypes.filter((s) => question.includes(s));
    const unitQuery = [...scenes, ...types].reduce((s, key) => s.replaceAll(key, ''), question).toLowerCase();
    const units = [...contexts].filter(([, c]) => c.unit.length >= 2 && unitQuery.includes(c.unit.toLowerCase()));
    const unitSignals = new Set(units.map(([r]) => r.id));
    const focused = scenes.length || types.length || unitSignals.size;
    const fitsScene = (m) =>
      (!scenes.length || scenes.includes(m.scenario)) &&
      (!types.length || types.includes(m.matchType));
    const ranked = [...candidates.values()]
      .map((x) => {
        const name = display(x.record).toLowerCase();
        const haystack = [name, contexts.get(x.record)?.unit, ...Object.values(select(x.record, x.table))]
          .join(' ').toLowerCase();
        const exact = [name, x.record.alias, x.record.shortName].some(
          (v) => typeof v === 'string' && v.length >= 2 && question.toLowerCase().includes(v.toLowerCase()),
        );
        const tokenScore = tokens.filter((t) => haystack.includes(t)).length;
        return { ...x, exact, weight: (exact ? 30 : 0) + tokenScore };
      })
      .filter((r) => r.weight)
      .sort((a, b) => b.weight - a.weight);
    if (!ranked.length && !focused) ranked.push(...hits);
    const owners = new Set();
    const relevant = focused ? ranked.filter((x) => x.exact) : ranked;
    for (const { table: key, record: r, exact } of relevant.slice(0, 10)) {
      add(key, r);
      if (exact && people.has(r.id)) {
        owners.add(r.id);
        for (const a of current) if (a.contactId === r.id) owners.add(a.companyId);
      }
    }
    const associated = new Set(
      [...contexts.keys()].filter((x) => relatedTo(x, owners)).map((r) => r.id),
    );
    const links = pairs.filter(
      (m) => fitsScene(m) && (!unitSignals.size || unitSignals.has(m.needId) || unitSignals.has(m.resourceId)) &&
        ((focused && !relevant.length) ||
          seen.has('needs/' + m.needId) ||
          seen.has('resources/' + m.resourceId) ||
          associated.has(m.needId) ||
          associated.has(m.resourceId)),
    );
    links.slice(0, 5).forEach(addPair);
    if (!focused) related(owners);
    if (!links.length && focused) {
      for (const [row] of unitSignals.size ? units : contexts) {
        if (fitsScene(row) && (!relevant.length || relatedTo(row, owners)))
          add(data.needs.includes(row) ? 'needs' : 'resources', row);
        if (facts.length >= 10) break;
      }
    }
    if (!focused && !facts.length && /商机|机会|优先|变现|经营|回款|复盘|最值得|今天|本周|下一步/.test(question))
      return evidenceFor(data, { mode: 'priority' });
  }
  return {
    sources,
    context: { 记录: facts, 候选匹配: pairings, ...(mode === 'priority' ? { 经营统计: review(data) } : {}) },
  };
}
