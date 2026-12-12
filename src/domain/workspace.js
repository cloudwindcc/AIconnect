export const labels = {
  contacts: '人脉',
  companies: '公司',
  affiliations: '任职',
  relationships: '关系',
  needs: '需求',
  resources: '资源',
  tasks: '待办',
  interactions: '互动',
  introductions: '引荐',
  deals: '项目',
  engagements: '委托',
  milestones: '交付',
  payments: '收款',
  costs: '支出',
  matches: '匹配',
  inquiries: '来询',
};
export const empty = () => Object.fromEntries(Object.keys(labels).map((k) => [k, []]));
export const active = (data) =>
  Object.fromEntries(Object.keys(labels).map((k) => [k, (data[k] || []).filter((x) => !x.archived)]));
export const uid = () => crypto.randomUUID();
export const today = (days = 0) =>
  new Date(Date.now() + 8 * 3600000 + days * 86400000).toISOString().slice(0, 10);
export const display = (x) =>
  x?.name || x?.shortName || x?.alias || x?.title || x?.kind || (x?.id ? '未具名 · ' + x.id : '');
export const split = (x) =>
  Array.isArray(x)
    ? x
    : String(x || '')
        .split(/[、,，;；\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
export const stages = [
  '确认需求',
  '核实资源',
  '已报价',
  '已委托',
  '交付中',
  '已验收',
  '已结项',
  '暂停',
  '未成交',
];
export const money = (n, c) =>
  n == null || n === ''
    ? '—'
    : (c || '币种待定') + ' ' + Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
export const totals = (obj, key) =>
  Object.entries(obj)
    .map(([c, v]) => money(v[key], c))
    .join(' · ') || '—';
export const cashflow = (data, month = '') => {
  const result = {};
  for (const entry of data.engagements) {
    const currency = entry.currency;
    if (!['CNY', 'HKD', 'USD', 'EUR', 'PHP', 'SGD', 'AED', 'PGK'].includes(currency)) continue;
    const row = (result[currency] ??= {
      signed: 0,
      received: 0,
      refund: 0,
      cost: 0,
      contribution: 0,
      due: 0,
      period: 0,
      overdue: 0,
    });
    const rows = (table) => data[table].filter((r) => r.engagementId === entry.id);
    const cents = (n) => Math.round(Number(n || 0) * 100);
    const sum = (a, sign = () => 1) => a.reduce((s, r) => s + cents(r.amount) * sign(r), 0);
    const sign = (x) => (x.kind === '退款' ? -1 : 1);
    const payments = rows('payments');
    const net = sum(payments, sign);
    const costs = sum(rows('costs'));
    const payable = rows('milestones').filter((r) => r.status === '已验收');
    row.signed += cents(entry.amount);
    row.received += sum(payments.filter((p) => sign(p) > 0));
    row.refund += sum(payments.filter((p) => sign(p) < 0));
    row.cost += costs;
    row.contribution += net - costs;
    row.due += Math.max(0, sum(payable) - net);
    row.overdue += Math.max(0, sum(payable.filter((x) => x.due && x.due < today())) - net);
    row.period += sum(
      payments.filter((p) => p.date?.startsWith(month)),
      sign,
    );
  }
  for (const row of Object.values(result)) for (const key in row) row[key] /= 100;
  return result;
};
export function reminders(data) {
  return data.contacts
    .flatMap((c) => {
      if (c.noContact || c.cadence === '暂停') return [];
      const last =
        data.interactions
          .filter((x) => x.ownerId === c.id && x.date)
          .map((x) => x.date)
          .sort()
          .at(-1) || c.metAt;
      if (!last || !Number(c.cadence)) return [];
      const due = new Date(new Date(last + 'T00:00:00Z').getTime() + Number(c.cadence) * 86400000)
        .toISOString()
        .slice(0, 10);
      return due <= today(7) ? [{ ownerId: c.id, due, last }] : [];
    })
    .sort((a, b) => a.due.localeCompare(b.due));
}
export function paths(data, start, end) {
  const edges = new Map();
  function edge(a, b) {
    if (!a || !b) return;
    if (!edges.has(a)) edges.set(a, new Set());
    edges.get(a).add(b);
  }
  for (const x of [...data.affiliations.filter((x) => x.current !== false), ...data.relationships]) {
    const a = x.contactId || x.fromId,
      b = x.companyId || x.toId;
    edge(a, b);
    edge(b, a);
  }
  const blocked = new Set(data.contacts.filter((x) => x.noContact).map((x) => x.id));
  let queue = [[start]],
    out = [];
  while (queue.length && out.length < 4) {
    const route = queue.shift(),
      last = route.at(-1);
    if (blocked.has(last)) continue;
    if (last === end && route.length > 1) out.push(route);
    else if (route.length < 5)
      for (const target of edges.get(last) || []) {
        if (!route.includes(target) && queue.length < 1000) queue.push([...route, target]);
      }
  }
  return out;
}
export const canIntroduce = (r, people) =>
  r.fromId &&
  r.toId &&
  r.fromId !== r.toId &&
  r.scope?.trim() &&
  r.expires >= today() &&
  ['fromId', 'toId'].every((k) =>
    people.some((x) => x.id === r[k] && !x.noContact && x.cadence !== '暂停' && !x.archived),
  ) &&
  r.left === '同意' &&
  r.right === '同意';

export function review(data) {
  const recent = (d) => d && d >= today(-6) && d <= today();
  const promises = data.tasks.filter((x) => x.promise && recent(x.due));
  const onTime = promises.filter((x) => x.status === '完成' && x.completedAt && x.completedAt <= x.due);
  const appointments = data.introductions.filter((x) => ['已引荐', '已会谈'].includes(x.status));
  const owned = data.deals.filter((x) => x.ownerId);
  const paid = new Set(
    data.engagements
      .filter((x) => data.payments.some((r) => r.engagementId === x.id && r.kind === '回款'))
      .map((x) => x.dealId),
  );
  const repeat = new Map();
  for (const x of owned.filter((x) => paid.has(x.id)))
    repeat.set(x.ownerId, (repeat.get(x.ownerId) || 0) + 1);
  const ratio = (n, d) => (d ? n + ' / ' + d + '（' + Math.round((100 * n) / d) + '%）' : '暂无样本');
  return [
    ['近七天有效互动', data.interactions.filter((x) => recent(x.date)).length + ' 次'],
    ['近七天到期承诺按时完成', ratio(onTime.length, promises.length)],
    ['逾期未完成', data.tasks.filter((x) => x.status !== '完成' && x.due && x.due < today()).length + ' 项'],
    [
      '引荐后会谈（累计）',
      ratio(appointments.filter((x) => x.status === '已会谈').length, appointments.length),
    ],
    ['有回款项目（累计）', paid.size + ' 个'],
    ['多项目付费客户（累计）', [...repeat.values()].filter((n) => n >= 2).length + ' 位'],
  ];
}
