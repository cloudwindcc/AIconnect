import { today as day } from './workspace.js';
import { requiresReview } from './review.js';
import { recordedRelation, signalContext, routeFinder } from './business.js';
import { classifyPair } from './scenarios.js';

// All suggestions are computed in memory. No third party receives notes or identifiers.
const rows = (data, table) => (data[table] || []).filter((row) => !row.archived);
const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);
const clean = (value) =>
  String(value ?? '')
    .normalize('NFKC')
    .trim()
    .toLowerCase();
const label = (record) => record?.name || record?.shortName || record?.title || record?.alias || '未命名';
const finished = (row) => /^(完成|已完成|取消|已取消|关闭|已关闭|已结案|已交付|已失效)$/.test(row.status);
const refused = (row) =>
  row.blocked ||
  row.conflict ||
  row.noContact ||
  row.doNotContact ||
  row.cadence === '暂停' ||
  row.consent === false ||
  row.fromConsent === false ||
  row.toConsent === false ||
  /拒绝|撤销|冲突|禁止|勿扰|不愿|暂停|失效|过期|不同意|已撤回/.test(
    [
      row.status,
      row.consent,
      row.kind,
      row.permission,
      row.fromConsent,
      row.toConsent,
      row.left,
      row.right,
    ].join(' '),
  );
const active = (row, today) => !finished(row) && !refused(row) && (!row.expires || row.expires >= today);
export { active as availableForMatching };
const intersection = (a, b) => [...a].filter((key) => b.has(key));

// Match capabilities, not topic co-occurrences in biographies or private notes.
const concepts = [
  [
    '海外营销',
    /海外营销|海外推广|出海营销|国际营销|全球营销|跨境营销|ai营销|数字营销|品牌营销|品牌推广|市场推广|广告投放|digital marketing|overseas marketing/,
  ],
  [
    '渠道拓展',
    /渠道拓展|渠道出海|渠道开发|销售渠道|海外渠道|渠道代理|渠道伙伴|销售伙伴|渠道资源|渠道商|代理商|经销商|分销商|经销渠道|市场拓展|拓展.{0,4}市场|客户拓展|distributors?/,
  ],
  ['客户引荐', /客户引荐|客户资源|客户转介|客户线索|商会引荐|会员引荐|会员资源|获客渠道|对接.{0,6}客户/],
  ['企业落地', /香港落地|香港落户|落地香港|入驻|入园|园区落地|企业落地/],
  ['补贴申请', /政府补贴|补贴申请|政府资助|补助申请/],
  ['企业服务', /企业服务|公司注册|corporate services/],
  ['芯片', /半导体|芯片|集成电路|semiconductor/],
  ['存储器', /内存|存储器|\b(dram|ddr\d?|ram)\b/],
  ['硬件采购', /硬件采购|设备采购|采购.{0,5}(硬件|设备|零部件)|零部件采购|硬件供应|设备供应/],
  ['供应链', /供应链|supply chain/],
  ['物流', /物流|货运|国际运输|跨境配送|运输服务|logistics/],
  ['仓储', /海外仓|仓储|仓配|warehousing/],
  ['代工', /代工|委托生产|\b(?:oem|odm)\b/],
  [
    '采购认证',
    /(?:采购|供应链).{0,8}(?:认证|资格证|考证)|\b(?:m|f)?cips\b|(?:procurement|supply chain).{0,18}(?:certification|qualification)/,
  ],
  ['云服务', /云计算|云服务|云资源|cloud services?|cloud computing/],
  ['数据中心', /数据中心|机房|\bidc\b|data cent(er|re)/],
  ['机器人', /机器人|robotics?|具身智能/],
  ['自动化', /工业自动化|智能制造|工业设备|industrial automation/],
  ['新能源', /新能源|储能|光伏|energy storage/],
  ['生物医药', /生物医药|生物制药|生命科学|生物科技|biotech/],
  ['人工智能', /人工智能|\bai\b/],
  ['消费零售', /新消费|消费零售|消费品牌/],
  ['融资顾问', /融资顾问|财务顾问/],
  [
    '产业投资',
    /融资|募资|pre[ -]?ipo|一级投资|产业投资|产业基金|风险投资|创投|风投|出资方|资金方|投资方|投资人|寻求资金|资金支持|资金需求|提供资金|股权投资|初创投资|创业投资|投资标的|投资项目|可投项目|项目推荐|venture capital|fundraising/,
  ],
  ['支付', /跨境支付|国际支付|跨境收付|支付渠道|支付服务|cross.border payments?/],
  ['外汇', /外汇|换汇|结汇|兑汇|货币兑换|\bfx\b|foreign exchange/],
  ['稳定币', /稳定币|stablecoins?/],
  ['资产代币化', /\brwa\b|资产代币化|实物资产上链/],
  ['黄金', /实物黄金|黄金贸易|贵金属|金矿|黄金交易/],
  ['对冲', /对冲|套期保值|hedging/],
];
const broad =
  /^(企业|技术|项目|资源|渠道|营销|市场|合作|行业|拓展|金融|服务|科技|海外|投资|平台|国际|全球|中国|内地|顾问|ai|其他|未知|待核实|上市公司|联系人|公司|跨境|销售增长|成本节约|降本|供需匹配|资源匹配|资金匹配)$/;
const geography =
  /^(中国大陆|香港|澳门|台湾|欧洲|亚洲|非洲|亚太|东南亚|中东|美洲|大湾区|深圳|北京|上海|广州|东莞|苏州|新加坡|迪拜|.*[省市国])$/;

function topics(row) {
  const tags = list(row.tags).map(clean);
  const text = [clean(row.name), ...tags].join(' ');
  const keys = new Set(concepts.filter(([, pattern]) => pattern.test(text)).map(([key]) => key));
  for (const tag of tags) {
    if (tag.length >= 2 && !broad.test(tag) && !geography.test(tag) && !list(row.regions).includes(tag))
      keys.add(tag);
  }
  // Also recognize user-defined English acronyms such as PCB in untagged records.
  for (const word of text.match(/[a-z][a-z0-9]{2,}/g) || []) {
    if (!/^(and|the|for|with|need|service|services|market|global|company|group|provider)$/.test(word))
      keys.add(word);
  }
  return { row, keys, text, regions: new Set(list(row.regions).map(clean)) };
}

function peopleIndex(data) {
  return new Map([...rows(data, 'contacts'), ...rows(data, 'companies')].map((r) => [r.id, r]));
}

const involves = (edge, id) => edge.fromId === id || edge.toId === id;
const other = (edge, id) => (edge.fromId === id ? edge.toId : edge.fromId);
const pair = (a, b) => JSON.stringify([a, b]);

export function suggestMatches(data) {
  const today = day(0);
  const people = peopleIndex(data);
  const archived = new Set(
    [...(data.contacts || []), ...(data.companies || [])].filter((p) => p.archived).map((p) => p.id),
  );
  const completeDirectory = Array.isArray(data.companies) && Array.isArray(data.contacts);
  const sectors = (id) =>
    new Set([...list(people.get(id)?.industries), ...list(people.get(id)?.industry)].map(clean));
  const contexts = new Map();
  function context(row) {
    if (!contexts.has(row)) {
      const { company, unit, invalid } = signalContext(data, row);
      const parties = company && company.id !== row.ownerId ? [row.ownerId, company.id] : [row.ownerId];
      contexts.set(row, {
        invalid: invalid || (company && !active(company, today)),
        parties,
        organization: company?.id || row.ownerId,
        unit: clean(unit),
        sectors: new Set(parties.flatMap((id) => [...sectors(id)])),
      });
    }
    return contexts.get(row);
  }
  const available = (key) =>
    rows(data, key)
      .filter(
        (r) =>
          r.id &&
          r.ownerId &&
          !archived.has(r.ownerId) &&
          (!completeDirectory || people.has(r.ownerId)) &&
          !refused(people.get(r.ownerId) || {}) &&
          active(r, today) &&
          (!r.due || r.due >= today) &&
          !context(r).invalid,
      )
      .map((row) => ({ ...topics(row), ...context(row) }));
  const introduced = rows(data, 'introductions');
  // Two units of the same organisation can independently answer a need.
  const resources = new Map((data.resources || []).map((x) => [x.id, x]));
  const keyFor = (row) => {
    const resource = resources.get(row.resourceId);
    if (!resource) return null;
    const { organization, unit } = context(resource);
    return JSON.stringify([row.needId, organization, unit]);
  };
  const skipped = new Set(
    [
      ...rows(data, 'matches').filter((m) => /忽略|立项/.test(m.status)),
      ...rows(data, 'deals'),
    ].map(keyFor),
  );
  // Explicit refusals, unlike a dismissed suggestion, apply across business units.
  const declined = new Set();
  for (const row of [...rows(data, 'matches'), ...introduced].filter(refused)) {
    const resource = resources.get(row.resourceId);
    if (resource) for (const id of context(resource).parties) declined.add(pair(row.needId, id));
  }
  const edges = rows(data, 'relationships');
  const conflicts = [...edges, ...introduced].filter(refused);
  const affiliations = rows(data, 'affiliations').filter((x) => x.current === true);
  const providers = available('resources');
  const findRoute = routeFinder(data);
  const results = [];
  for (const request of available('needs')) {
    const need = request.row;
    for (const provider of providers) {
      const resource = provider.row;
      const a = need.ownerId;
      const b = resource.ownerId;
      if (
        request.parties.some((x) => provider.parties.some((y) =>
          x === y || people.get(x)?.possibleDuplicateId === y || people.get(y)?.possibleDuplicateId === x)) ||
        provider.parties.some((id) => declined.has(pair(need.id, id)))
      )
        continue;
      const shared = intersection(request.keys, provider.keys);
      const market = request.keys.has('渠道拓展') || request.keys.has('海外营销');
      const places = intersection(request.regions, provider.regions);
      const landing = market && places.length && provider.keys.has('企业落地');
      const match = classifyPair(request, provider, shared, landing);
      if (!match) continue;
      const capital = match.matchType === '资金匹配';
      // A product or target country in common is not evidence of a distribution service.
      if (!capital && market && !landing) {
        if (!shared.some((k) => ['渠道拓展', '海外营销', '产品推广'].includes(k))) continue;
        if (/未说明对外|仅供自用|不提供分销/.test(resource.notes || '')) continue;
        if (!/渠道|营销|推广|分销|经销|代理商|广告|零售|distribut|marketing/.test(provider.text)) continue;
        if (/超市|零售/.test(provider.text) && (!places.length || /企业客户|b2b/.test(request.text)))
          continue;
        if (request.regions.size && provider.regions.size && !places.length && !provider.keys.has('海外营销'))
          continue;
      }
      if (request.keys.has('资产代币化') && !provider.keys.has('资产代币化') && !provider.keys.has('稳定币'))
        continue;
      if (request.keys.has('采购认证') && !provider.keys.has('采购认证')) continue;
      if (/pre[ -]?ipo/.test(request.text) && /初创|a\s*轮/.test(provider.text)) continue;
      if (
        affiliations.some(
          (f) => (f.contactId === a && f.companyId === b) || (f.contactId === b && f.companyId === a),
        )
      )
        continue;
      const direct = edges.filter((e) => involves(e, a) && other(e, a) === b);
      if (conflicts.some((edge) => request.parties.some((x) =>
        involves(edge, x) && provider.parties.includes(other(edge, x)))))
        continue;
      if (resource.availableFrom && need.due && resource.availableFrom > need.due) continue;
      const budgetKnown =
        !capital && need.amount > 0 && resource.fee > 0 && need.currency && need.currency === resource.currency;
      if (budgetKnown && need.amount < resource.fee) continue;
      if (need.strictRegion && request.regions.size && provider.regions.size && !places.length) continue;
      if (!capital && need.stage && resource.stages?.length && !resource.stages.includes(need.stage)) continue;
      const reasons = [
        match.reason || (landing
          ? '目标地区有落地支持，需另行确认是否计划入驻'
          : '供需方向相符 · ' + shared.slice(0, 4).join('、')),
      ];
      if (capital && shared.length) reasons.push('共同方向 · ' + shared.slice(0, 4).join('、'));
      let score = Math.min(35, 20 + shared.length * 5);
      const connection = direct.find((e) => recordedRelation(e) && active(e, today));
      if (connection) {
        score += connection.status === '已确认' ? 20 : 10;
        reasons.push('有记录的关系 · ' + connection.kind);
      } else {
        const path = findRoute(need, resource);
        if (path.length) {
          score += 12 - 2 * (path.length - 1);
          reasons.push('存在已记录的人际路径 · ' + (path.length - 1) + ' 步，尚需征得引荐同意');
        }
      }
      if (resource.status === '已确认' || resource.verified === true) {
        score += 15;
        reasons.push('供给方能力已核实');
      }
      const overlap = intersection(sectors(a), sectors(b)).filter(
        (s) => !broad.test(s) && !shared.includes(s),
      );
      if (places.length) {
        score += 7;
        reasons.push('覆盖地区 · ' + places.join('、'));
      }
      if (overlap.length) {
        score += 3;
        reasons.push('行业重合 · ' + overlap.join('、'));
      }
      if (budgetKnown) {
        score += 10;
        reasons.push('同币种报价在预算内');
      }
      if (need.due && resource.availableFrom && (!resource.expires || resource.expires >= need.due)) {
        score += 10;
        reasons.push('可用时间与截止日期相符');
      }
      // An investor in the provider's biography does not make a marketing request a financial service.
      const restricted = capital || requiresReview(need, resource);
      const service = restricted
        ? '仅整理业务范围和待核实问题，交由相应专业人士复核'
        : landing
          ? '企业落地需求访谈及入驻条件梳理'
          : market
            ? '市场调研、渠道筛选或小规模推广试点'
            : /采购|硬件|供应链|设备/.test(request.text)
              ? '采购需求梳理与供应商初筛'
              : '需求访谈与合作可行性评估';
      const checks = [];
      if (capital) checks.push('核实资金方和项目方意向、轮次、币种及金额范围');
      if (!request.unit || !provider.unit) checks.push('确认事项所属的业务板块');
      if (landing) checks.push('先确认是否有实体落地需求');
      if (restricted) checks.push('先核实适用监管要求及相关资质');
      if (need.status !== '已确认') checks.push('确认具体需求、预算与期限');
      if (resource.status !== '已确认') checks.push('核实资源可用性与交付条件');
      if (request.regions.size && !places.length) checks.push('核实目标地区覆盖');
      checks.push('引荐前分别征得双方同意');
      results.push({
        id: 'match_' + need.id.length + '_' + need.id + '_' + resource.id,
        needId: need.id,
        resourceId: resource.id,
        scenario: match.scenario,
        matchType: match.matchType,
        outcome: match.outcome,
        score,
        reasons,
        restricted,
        service,
        nextStep: checks.join('，') + '。',
      });
    }
  }
  results.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return results.filter((m) => {
    const key = keyFor(m);
    if (skipped.has(key)) return false;
    skipped.add(key);
    return true;
  });
}

const searchable = ['contacts', 'companies', 'needs', 'resources', 'tasks', 'deals', 'interactions'];
const fields = [
  'name',
  'alias',
  'shortName',
  'title',
  'organization',
  'industry',
  'industries',
  'capabilities',
  'regions',
  'region',
  'city',
  'tags',
  'mainBusiness',
  'businessUnits',
  'businessUnit',
  'scenario',
  'matchType',
  'capitalRole',
  'capitalStage',
  'painPoints',
  'notes',
  'kind',
  'phone',
  'email',
  'wechat',
];
const describe = (record) =>
  fields
    .flatMap((key) => list(record?.[key]))
    .map(clean)
    .join(' ');
const named = (record) =>
  [record?.name, ...list(record?.alias), record?.shortName].filter(Boolean).map(clean);
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const stopWords =
  /^(我|他|她|它|在|做|找|查|人|有|要|帮|及|去|的|了|与|是|和|想|能|把|还|哪|不|到|过|给|但|让|我有|我的|我在|我想|找人|我们|一个|业务|方面|领域|工作|任职)$/;

function keywords(raw) {
  const q = raw.replace(
    /请问|麻烦|帮我|给我|可以|能够|能否|找一下|谁|哪些人?|哪个|有没有|联系人|人脉|朋友|顾问|认识|见过|最近|关于|帮忙|提供|什么|相关|推荐|列出|搜索|查询|介绍一下|一下|查看|会前简报|会前准备|会前|准备|会面|有关系|关系|引荐|已经|需要|适合|还没|未完成|未兑现|没完成|未处理|待完成|没兑现|资源|需求|承诺|待办|任务|逾期|过期|超期|到期|今天|今日|本周|上周|这周|跟进|所有|正在|从事|和我|兑现|答应|帮助|完成|即将|擅长|了解|[吗呢？?]/g,
    ' ',
  );
  const words = [];
  for (const token of q.split(/\s+/)) {
    const parts = [...segmenter.segment(token)]
      .filter((t) => t.isWordLike && !stopWords.test(t.segment))
      .map((t) => t.segment);
    // ICU sometimes splits 东南亚 or a person's name into single characters.
    for (let i = 0; i < parts.length; i++) {
      if (i + 1 < parts.length && (parts[i].length === 1 || parts[i + 1].length === 1)) {
        words.push(parts[i] + parts[++i]);
      } else words.push(parts[i]);
    }
  }
  return [...new Set(words)];
}

function hasTerm(content, term) {
  if (content.includes(term)) return true;
  return concepts.some(
    ([name, pattern]) =>
      (term === name || pattern.test(term) || (term === '渠道' && name === '渠道拓展')) &&
      pattern.test(content),
  );
}

export function search(data, query) {
  const q = clean(query);
  if (!q) return [];
  const people = peopleIndex(data);
  const today = day(0);
  const overdue = /逾期|过期|超期/.test(q);
  const taskQuery = overdue || /待办|任务|承诺|答应|跟进|兑现|到期/.test(q);
  const peopleQuery = /人脉|谁|哪些人|联系人|朋友|认识|顾问|会前|会面|找人|的人/.test(q);
  const target = taskQuery
    ? ['tasks']
    : peopleQuery
      ? ['contacts']
      : q.includes('资源')
        ? ['resources']
        : q.includes('需求')
          ? ['needs']
          : searchable;
  const terms = keywords(q);
  if (!terms.length && target === searchable) return [];
  const direct = rows(data, 'relationships');
  const jobs = rows(data, 'affiliations');
  const monday = (new Date(today).getUTCDay() + 6) % 7;
  const results = [];
  for (const table of target) {
    for (const record of rows(data, table)) {
      if (
        taskQuery &&
        (finished(record) ||
          (record.promise === false && /承诺|兑现|答应/.test(q)) ||
          (overdue && !(record.due && record.due < today)) ||
          (/今天|今日/.test(q) && record.due !== today))
      )
        continue;
      if (taskQuery && /本周|这周|上周/.test(q)) {
        const start = -monday - (q.includes('上周') ? 7 : 0);
        if (!record.due || record.due < day(start) || record.due > day(start + 6)) continue;
      }
      if (taskQuery && q.includes('即将') && (!record.due || record.due < today || record.due > day(7)))
        continue;
      if (table === 'contacts' && /顾问/.test(q) && !record.advisor && !/顾问/.test(record.title)) continue;
      if ((table === 'resources' || table === 'needs') && !active(record, today)) continue;
      const owner = people.get(record.ownerId);
      const content = describe(record);
      const sources = [
        {
          text: content,
          reason:
            table === 'tasks' ? [owner && label(owner), record.due].filter(Boolean).join(' · ') : '档案内容',
        },
      ];
      if (owner) sources.push({ text: named(owner).join(' '), reason: '关联 · ' + label(owner) });
      if (['contacts', 'companies'].includes(table)) {
        for (const job of jobs.filter((j) => j.contactId === record.id || j.companyId === record.id)) {
          const partner = people.get(job.contactId === record.id ? job.companyId : job.contactId);
          sources.push({
            text: describe(job) + ' ' + named(partner).join(' '),
            reason: '任职 · ' + (partner ? label(partner) : job.organization || job.title),
          });
        }
        for (const edge of direct.filter((e) => involves(e, record.id))) {
          const peer = people.get(other(edge, record.id));
          if (peer)
            sources.push({
              text: named(peer).join(' ') + ' ' + clean(edge.kind),
              reason: '关系 · ' + label(peer) + ' · ' + edge.kind,
            });
        }
        for (const key of ['resources', 'needs', 'interactions']) {
          for (const row of rows(data, key).filter((x) => x.ownerId === record.id && active(x, today))) {
            sources.push({
              text: describe(row),
              reason:
                (key === 'resources' ? '资源' : key === 'needs' ? '需求' : '互动') +
                ' · ' +
                (row.name || row.date || row.kind || ''),
            });
          }
        }
      }
      const hits = terms.map((term) => sources.find((s) => hasTerm(s.text, term)));
      if (!hits.every(Boolean)) continue;
      const exact = named(record).some((name) => q.includes(name));
      if (exact && /谁认识|哪些人认识/.test(q)) continue;
      if (!exact && /会前|会面/.test(q) && hits.some((h) => h.reason.startsWith('关系'))) continue;
      const score = (exact ? 100 : 0) + hits.filter((s) => s === sources[0]).length;
      const reason = hits.find((s) => s !== sources[0])?.reason || sources[0].reason;
      results.push({ table, record, reason: reason || '符合查询条件', score });
    }
  }
  return results
    .sort((a, b) => b.score - a.score || (a.record.due || '9999').localeCompare(b.record.due || '9999'))
    .map(({ table, record, reason }) => ({ table, record, reason }));
}

export function brief(data, id) {
  const people = peopleIndex(data);
  const person = people.get(id);
  if (!person) return '尚无可用档案。';
  const today = day(0);
  const lines = [
    [label(person), person.organization, person.title, person.city || list(person.regions).join('、')]
      .filter(Boolean)
      .join(' · '),
  ];
  const section = (name, items) => {
    if (items.length) lines.push(name + ' · ' + [...new Set(items)].slice(0, 4).join('、'));
  };
  const roles = rows(data, 'affiliations').filter((r) => r.contactId === id || r.companyId === id);
  section(
    '相关任职',
    roles.map((f) =>
      [
        f.current === false ? '曾任' : '',
        f.contactId === id ? f.organization : people.get(f.contactId)?.name,
        f.title,
      ]
        .filter(Boolean)
        .join(' '),
    ),
  );
  const edges = rows(data, 'relationships').filter((e) => involves(e, id) && people.has(other(e, id)));
  section(
    '关系记录',
    edges.map((e) => label(people.get(other(e, id))) + '（' + e.kind + '）'),
  );
  const relevant = new Set([
    id,
    ...roles.filter((f) => f.current === true && f.contactId === id && f.companyId).map((f) => f.companyId),
  ]);
  for (const key of ['needs', 'resources']) {
    const items = rows(data, key).filter((r) => relevant.has(r.ownerId) && active(r, today));
    section(
      key === 'needs' ? '当前需求' : '可用线索',
      items.map(
        (r) =>
          (r.ownerId === id ? '' : label(people.get(r.ownerId)) + ' · ') +
          label(r) +
          (r.status === '已确认' ? '' : '（待确认）'),
      ),
    );
  }
  const last = rows(data, 'interactions')
    .filter((x) => x.ownerId === id && x.notes)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
  if (last)
    lines.push('上次互动 · ' + [last.date, last.kind, last.notes.slice(0, 180)].filter(Boolean).join(' '));
  const tasks = rows(data, 'tasks')
    .filter((t) => t.ownerId === id && !finished(t))
    .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  section(
    '待完成',
    tasks.map((t) => (t.due ? t.due + (t.due < today ? ' 已逾期 ' : ' ') : '') + t.title),
  );
  if (refused(person)) lines.push('已标记暂停联系，请尊重对方意愿。');
  if (lines.length === 1) lines.push('尚无互动或后续事项记录。');
  return lines.join('\n');
}

function parseDeadline(clause) {
  const today = new Date(day(0) + 'T00:00:00Z');
  const date = clause.match(/(?:(\d{4})[-/年])?(\d{1,2})[-/月](\d{1,2})(?:日|号)?/);
  if (date) {
    let year = Number(date[1]) || today.getUTCFullYear();
    const month = Number(date[2]) - 1;
    const n = Number(date[3]);
    const candidate = () => new Date(Date.UTC(year, month, n));
    if (!date[1] && candidate() < today) year++;
    const chosen = candidate();
    return chosen.getUTCMonth() === month && chosen.getUTCDate() === n
      ? chosen.toISOString().slice(0, 10)
      : '';
  }
  const weekday = clause.match(/(下下|下|本|这)?(?:星期|周|礼拜)([一二三四五六日天])/);
  if (weekday) {
    const delta = '一二三四五六日'.indexOf(weekday[2].replace('天', '日')) - ((today.getUTCDay() + 6) % 7);
    return day(
      delta + (weekday[1]?.startsWith('下') ? weekday[1].length * 7 : !weekday[1] && delta < 0 ? 7 : 0),
    );
  }
  const relative = clause.match(/大后天|后天|明天|明早|明晚|明日|今天|今日|今晚/);
  return relative ? day({ 大后天: 3, 后天: 2, 明天: 1, 明早: 1, 明晚: 1, 明日: 1 }[relative[0]] || 0) : '';
}

function extractBudget(text) {
  const match = text.match(
    /预算(?:约为|大概|大约|约|为|是|有|在|上限|[: ]|不超过)*(人民币|港币|港元|美元|美金|CNY|HKD|USD|RMB|HK\$|US\$)?\s*(\d+(?:\.\d+)?)\s*(亿|万|千|[mk])?\s*(人民币|港币|港元|美元|美金|CNY|HKD|USD|RMB)?/i,
  );
  if (!match) return { budget: '', currency: '' };
  const unit = match[3]?.toLowerCase();
  const currency = match[1] || match[4] || '';
  const amount = Number(match[2]) * ({ 亿: 1e8, 万: 1e4, 千: 1e3, m: 1e6, k: 1e3 }[unit] || 1);
  return {
    budget: Number.isFinite(amount) ? Math.round(amount * 100) / 100 : '',
    currency: /美|US/i.test(currency) ? 'USD' : /港|HK/i.test(currency) ? 'HKD' : currency ? 'CNY' : '',
  };
}

const cities =
  '深圳|东莞|苏州|上海|北京|广州|杭州|成都|武汉|珠海|南京|厦门|宁波|重庆|无锡|佛山|青岛|天津|郑州|长沙|西安|合肥';
const regions =
  '中国大陆|香港|澳门|台湾|新加坡|马来西亚|菲律宾|越南|印尼|印度尼西亚|泰国|日本|韩国|印度|巴西|德国|澳洲|澳大利亚|美国|英国|加拿大|迪拜|阿联酋|沙特|东南亚|中东|亚太|欧洲|拉美|非洲|海外';
const place = new RegExp(cities + '|' + regions);
const sector =
  /工业自动化|工业设备|半导体|智能制造|人工智能|智能机器人|机器人|具身智能|消费电子|新能源|储能|光伏|医疗器械|生物医药|跨境电商|软件|物流|云计算|金融科技|教育|食品|电商|供应链|SaaS|FinTech|AI营销/i;

// Extract a draft only. Preserve the user's original text for review in the caller.
export function parseNote(value) {
  const text = String(value || '')
    .normalize('NFKC')
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .trim();
  const clauses = text
    .split(/[。,，、;；!！?？\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const task =
    clauses.find(
      (s) =>
        /我(?:已|会|要|将|答应|承诺|负责|来|需要)|提醒我|记得|承诺|待办|答应|下次跟进/.test(s) ||
        (/联系|跟进|回复|安排|回访|发给|发送|报价/.test(s) && parseDeadline(s)),
    ) || '';
  const facts = clauses.filter((s) => s !== task);
  const request = /(?:想要|想|正在|计划|希望|需要|需求:?|有意|在找|打算|拟)(?:能|要)?|寻找|寻求|找一家/;
  const ask = facts.find((s) => request.test(s) && !/不想|不需要|暂无|没有需求|无需/.test(s)) || '';
  const need = ask
    .slice(ask.search(request))
    .replace(/^(?:想要|想|正在|计划|希望|需要|需求:?|有意|打算|拟)(?:能|要)?/, '')
    .trim();
  const offer = /拥有|能提供|可以提供|可提供|擅长|主营|具备|可引荐|有自己的|资源:|手上有|手头有/;
  const supplied =
    facts.find((s) => offer.test(s) && !request.test(s) && !/无法|没有|不具备|不能/.test(s)) || '';
  const resource = supplied
    .slice(supplied.search(offer))
    .replace(/^(?:拥有|能提供|可以提供|可提供|擅长|主营|具备|资源:|手上有|手头有|有自己的)/, '')
    .trim();
  const subject = facts
    .join(',')
    .split(request)[0]
    .split(/(?:认识了?|见到了?|见了|拜访了?|介绍了?我认识)/)
    .pop();
  const name =
    subject.match(
      /(?:联系人|姓名|名字)(?:是|叫做?|:)?\s*([A-Za-z][A-Za-z .'-]*|[\u4e00-\u9fff]{1,4})/,
    )?.[1] ||
    subject.match(
      /(?:^|的|,|和|与|\s)([\u4e00-\u9fff]{1,3}(?:先生|女士|老师|总|董|经理|博士))(?!经理|监|裁|部|事)/,
    )?.[1] ||
    subject.match(/^\s*([A-Za-z][A-Za-z .'-]*)(?:,|$|在|是)/)?.[1] ||
    (subject !== facts.join(',').split(request)[0] &&
      subject.match(/^([\u4e00-\u9fff]{2,3})(?=,|$|在|是)/)?.[1]) ||
    '';
  const company =
    subject.match(/(?:公司名称|公司名|单位|公司叫做?|所在公司)(?:是|为|:)?\s*([^,]+)/)?.[1] ||
    subject.match(/(?:来自|任职于|就职于|在)([^,]{2,26}?(?:有限公司|公司|集团|事务所|研究院))/)?.[1] ||
    subject.match(/(?:^|,)([^,]{2,26}?(?:有限公司|公司|集团|事务所|研究院))/)?.[1] ||
    '';
  const organization =
    /一家|某|这家/.test(company) ||
    !company
      .replace(place, '')
      .replace(sector, '')
      .replace(/有限公司|公司/, '')
      ? ''
      : company;
  const location = subject.match(place)?.[0] || '';
  const city = new RegExp(cities).test(location) ? location : '';
  return {
    name: name.trim(),
    organization: organization.trim(),
    city,
    region: city ? '中国大陆' : location,
    industry: subject.match(sector)?.[0] || '',
    need,
    resource,
    task,
    due: parseDeadline(task),
    ...extractBudget(text),
    targetRegion: need.match(place)?.[0] || '',
  };
}
