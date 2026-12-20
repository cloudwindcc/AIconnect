// These are objectives for a follow-up, never claims about realised results.
const outcomes = {
  销售增长: '跟踪有效客户线索、成交率和新增订单金额',
  成本节约: '按同等用量、质量和交期，对比含切换费用的总成本',
  融资投资: '核实投资方向、轮次和金额范围，跟踪进入尽调的项目数',
  待确认: '先与需求方确认业务目标和衡量指标',
};

const sectors = new Set(['机器人', '芯片', '存储器', '新能源', '生物医药', '自动化', '云服务', '数据中心', '人工智能', '消费零售']);
const sectorOnly = new Set([...sectors, '供应链', '制造业', '智能制造', '互联网', '物流', '零售', '医疗']);
const specificAction = /采购|购买|供应商|引荐|推介|渠道|分销|获客|经销|代工|报价|降本|交付|租赁|外包|部署|运输|配送|仓储|培训|改造|安装|集成|咨询|认证|开发|生产|维修|服务|营销|广告|物流|成本/;
const specificOffer = /供应|供货|生产|提供|销售|租赁|代理|外包|维护|交付|设备|产品|厂商|整机|代工|报价|运输|配送|仓储|培训|改造|安装|集成|咨询|认证|维修|服务|营销|广告|渠道|物流|引荐/;
const seekProjects = /投资标的|投资项目|寻找.{0,6}项目|可投项目|项目来源|项目推荐|项目库|项目储备|寻求标的/;
const seekFunds = /融资|募资|出资方|资金方|找.{0,8}投资人|寻求资金|资金支持|资金需求|fundraising/;
const offerProjects = /提供项目|投资标的|可投项目|项目推荐|项目来源|项目库|融资项目|融资需求|拟融资|寻求融资|寻找投资人|招募投资人|寻求资金|募集资金/;
const offerCapital = /提供资金|提供融资|出资方|资金方|投资人|股权投资|创投|风投|投资机构|风险投资|产业投资|一级投资|产业基金|投资基金|创业投资|可投资|venture capital/;

function stages(row, text) {
  const declared = row.capitalStage || row.stages || row.stage;
  const values = declared
    ? String(declared).split(/[,，、;；/|]/)
    : text.match(/pre[ -]?ipo|种子轮|天使轮|(?:pre[ -]?)?[a-h]\+?轮/gi) || [];
  return values.map((s) => s.normalize('NFKC').toLowerCase().replace(/[\s-]|轮$/g, ''))
    .filter((s) => s && !/^(不限|不限阶段|待确认|未定)$/.test(s));
}

function capitalPair(request, provider, shared) {
  const needRole = request.row.capitalRole || (
    seekProjects.test(request.text) ? '寻找项目' : seekFunds.test(request.text) ? '寻求资金' : ''
  );
  const offerRole = provider.row.capitalRole || (
    offerProjects.test(provider.text) ? '提供项目' : offerCapital.test(provider.text) ? '提供资金' : ''
  );
  if (!(needRole === '寻找项目' && offerRole === '提供项目') &&
      !(needRole === '寻求资金' && offerRole === '提供资金')) return null;
  const demand = stages(request.row, request.text);
  const supply = stages(provider.row, provider.text);
  if (demand.length && supply.length && !demand.some((stage) => supply.includes(stage))) return null;
  const focus = (item) => [...item.keys].filter((key) =>
    sectors.has(key) || item.sectors.has(key) ||
    (Array.isArray(item.row.tags) && item.row.tags.includes(key) &&
      !/投资|资金|项目|创投|融资|募资|产业基金|天使|种子|轮|ipo/.test(key)));
  const demandFocus = focus(request), supplyFocus = focus(provider);
  if (demandFocus.length && supplyFocus.length && !shared.some((key) =>
    demandFocus.includes(key) && supplyFocus.includes(key))) return null;
  const reason = needRole === '寻找项目' ? '投资方寻找项目，对方提供项目线索' : '项目方寻求资金，对方提供出资线索';
  return { scenario: '融资投资', matchType: '资金匹配', outcome: outcomes.融资投资, reason };
}

// A scene or unit label can narrow explicit supply and demand but cannot create them.
export function classifyPair(request, provider, shared, landing) {
  const need = request.row, resource = provider.row;
  if (need.scenario && resource.scenario && need.scenario !== resource.scenario) return null;
  if (need.matchType && resource.matchType && need.matchType !== resource.matchType) return null;
  const declared = need.scenario || resource.scenario;
  const type = need.matchType || resource.matchType;
  const funding = need.capitalRole || resource.capitalRole || type === '资金匹配' ||
    need.capitalStage || resource.capitalStage ||
    (request.keys.has('产业投资') && !/融资顾问|财务顾问/.test(request.text));
  if (funding) {
    if ((declared && declared !== '融资投资') || (type && type !== '资金匹配')) return null;
    return capitalPair(request, provider, shared);
  }
  // An inbound request copied into the resource directory still isn't an offer.
  if (/寻找|寻求|想找|需要|征集/.test(resource.name) &&
      !/提供|协助|代找|帮助|引荐|介绍/.test(resource.name)) return null;
  if (provider.keys.has('产业投资') &&
      !shared.some((key) => ['企业落地', '补贴申请', '融资顾问'].includes(key))) return null;
  if (!landing && !shared.length) return null;
  if (!landing && shared.every((key) => sectorOnly.has(key) || request.sectors.has(key) ||
      provider.sectors.has(key) || key === request.unit || key === provider.unit) &&
      !(specificAction.test(request.text) && specificOffer.test(provider.text))) return null;
  const channel = request.keys.has('渠道拓展') || request.keys.has('客户引荐');
  const growth = channel || request.keys.has('海外营销') || /销售增长|拓客|获客|销售线索|品牌推广|客户拓展/.test(request.text);
  const savings = /节约|节省|降本|降价|降低.{0,10}成本|比价|降费|降耗|替代|集采|成本优化|节能/.test(request.text)
    || (request.text.includes('采购') && !request.keys.has('采购认证'));
  const scenario = declared || (request.keys.has('融资顾问') ? '融资投资' :
    savings ? '成本节约' : growth ? '销售增长' : '待确认');
  const access = landing || channel || request.keys.has('采购认证') || /引荐|人脉|转介|会员资源|对接|场地|专家/.test(request.text);
  const matchType = type || (access ? '资源匹配' : '供需匹配');
  return { scenario, matchType, outcome: outcomes[scenario] || outcomes.待确认 };
}
