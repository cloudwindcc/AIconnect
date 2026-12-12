import { active, display, today, review, labels } from '../../src/domain/workspace.js';
import { search, suggestMatches } from '../../src/domain/assistant.js';
import { requiresReview } from '../../src/domain/review.js';
import { InputError } from './_gate.js';

export const cleanText = (v, max = 160) =>
  (typeof v === 'string' ? v : '')
    .replace(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi, '[邮箱]')
    .replace(/https?:\/\/[^\s，。]+/gi, '[网址]')
    .replace(/\b[a-f\d]{32,}\b/gi, '[密钥]')
    .replace(/(?:\+?\d[\s()-]*){10,}/g, '[号码]')
    .replace(/[\u0000-\u001f]/g, ' ')
    .trim()
    .slice(0, max);

const visible = (r) =>
  r &&
  !r.noContact &&
  r.cadence !== '暂停' &&
  !r.blocked &&
  !r.conflict &&
  r.consent !== false &&
  !/已关闭|完成|暂停|未成交|已结项|拒绝|撤回|撤销|失效|过期/.test(r.status || r.stage || '') &&
  (!r.expires || r.expires >= today());
const fields = {
  contacts: ['title', 'organization', 'regions', 'industries', 'capabilities'],
  companies: ['region', 'city', 'industry', 'mainBusiness', 'stage'],
  needs: ['tags', 'regions', 'status', 'stage', 'due', 'amount', 'currency'],
  resources: ['tags', 'regions', 'status', 'availableFrom', 'expires'],
  tasks: ['due', 'promise', 'status'],
  deals: ['stage', 'nextStep'],
};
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
  const people = new Map([...data.contacts, ...data.companies].filter(visible).map((r) => [r.id, r]));
  const current = data.affiliations.filter(
    (a) => a.current === true && people.has(a.contactId) && people.has(a.companyId),
  );
  const recipients = (owner) =>
    current
      .filter((a) => a.companyId === owner)
      .slice(0, 3)
      .map((a) => display(people.get(a.contactId)));
  const candidates = new Map();
  for (const key of Object.keys(fields)) {
    for (const r of data[key]) {
      if (!visible(r) || (r.ownerId && !people.has(r.ownerId))) continue;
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
    const label = cleanText(display(r), 130);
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
    if (owner && owner !== r) fact.归属 = cleanText(display(owner), 60);
    const contacts = recipients(ownerId);
    if (contacts.length) fact.当前联系人 = cleanText(contacts.join('、'), 100);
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
    if (!need || !resource) return;
    const a = add('needs', need),
      b = add('resources', resource);
    if (a && b) pairings.push({ 需求: a, 资源: b, 状态: m.restricted ? '仅限合规复核' : '候选，未确认合作' });
  };
  const related = (ids) => {
    for (const k of ['tasks', 'needs', 'resources', 'deals']) {
      for (const r of data[k].filter((x) => ids.has(x.ownerId))) add(k, r);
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
    for (const a of current)
      if (a.companyId === id || a.contactId === id) {
        ids.add(a.companyId);
        ids.add(a.contactId);
      }
    related(ids);
    for (const pid of ids)
      add(
        people.get(pid) && data.contacts.includes(people.get(pid)) ? 'contacts' : 'companies',
        people.get(pid),
      );
    const owned = new Set(
      [...data.needs, ...data.resources].filter((x) => ids.has(x.ownerId)).map((r) => r.id),
    );
    pairs
      .filter((m) => owned.has(m.needId) || owned.has(m.resourceId))
      .slice(0, 4)
      .forEach(addPair);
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
    const ranked = [...candidates.values()]
      .map((x) => {
        const name = display(x.record).toLowerCase();
        const haystack = (name + ' ' + Object.values(select(x.record, x.table)).join(' ')).toLowerCase();
        const exact = [name, x.record.alias, x.record.shortName].some(
          (v) => typeof v === 'string' && v.length >= 2 && question.toLowerCase().includes(v.toLowerCase()),
        );
        const tokenScore = tokens.filter((t) => haystack.includes(t)).length;
        return { ...x, exact, weight: (exact ? 30 : 0) + tokenScore };
      })
      .filter((r) => r.weight)
      .sort((a, b) => b.weight - a.weight);
    if (!ranked.length) ranked.push(...hits);
    const owners = new Set();
    for (const { table: key, record: r, exact } of ranked.slice(0, 10)) {
      add(key, r);
      if (exact && people.has(r.id)) {
        owners.add(r.id);
        for (const a of current) if (a.contactId === r.id) owners.add(a.companyId);
      }
    }
    const associated = new Set(
      [...data.needs, ...data.resources].filter((x) => owners.has(x.ownerId)).map((r) => r.id),
    );
    const links = pairs.filter(
      (m) =>
        seen.has('needs/' + m.needId) ||
        seen.has('resources/' + m.resourceId) ||
        associated.has(m.needId) ||
        associated.has(m.resourceId),
    );
    links.slice(0, 5).forEach(addPair);
    related(owners);
    if (!facts.length && /商机|机会|优先|变现|经营|回款|复盘|最值得|今天|本周|下一步/.test(question))
      return evidenceFor(data, { mode: 'priority' });
  }
  return {
    sources,
    context: { 记录: facts, 候选匹配: pairings, ...(mode === 'priority' ? { 经营统计: review(data) } : {}) },
  };
}
