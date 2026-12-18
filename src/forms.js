import { escapeHtml as h } from './security/html.js';
import { stages, display, split, labels } from './domain/workspace.js';

const currency = 'CNY|HKD|USD|EUR|PHP|SGD|AED|PGK';
const note = 'notes:备注:area',
  owner = 'ownerId:关联人或公司:@party';
const grant = '待确认|同意|拒绝|已撤回';
const signal = [
  'name:事项:text!',
  owner + '!',
  'tags:行业与能力标签:list',
  'regions:适用地区:list',
  'status:核实状态:待核实|已陈述|已确认|已关闭',
  'expires:有效期至:date',
  'amount:参考金额:money',
  'currency:币种:' + currency,
  'blocked:存在利益冲突或无法调用:bool',
  note,
];
const deal = 'dealId:所属项目:@deals';
const fee = [
  'engagementId:所属委托:@engagements!',
  'amount:金额:money!',
  'currency:币种（跟随委托）:' + currency + '!',
];
export const fields = {
  contacts: [
    'name:姓名:text!',
    'alias:别名',
    'advisor:顾问:bool',
    'member:会员:bool',
    'memberNo:会员编号',
    'organization:主要机构',
    'title:头衔',
    'regions:活动地区:list',
    'capabilities:关键能力:list',
    'industries:覆盖行业:list',
    'phone:电话',
    'email:邮箱',
    'wechat:微信',
    'website:网址',
    'address:地址',
    'language:常用语言',
    'group:关系类别:核心伙伴|关键连接人|潜在客户|资源提供方|专业顾问|行业朋友|新认识的人',
    'metAt:认识日期:date',
    'source:相识场合或介绍人',
    'trust:信任依据',
    'preference:沟通偏好',
    'cadence:回访间隔（天）:2|30|60|90|180|暂停',
    'noContact:暂停联系与引荐:bool',
    note,
  ],
  companies: [
    'name:公司名称',
    'shortName:简称',
    'region:地区',
    'city:城市',
    'industry:行业',
    'mainBusiness:主营业务',
    'revenue:收入规模（亿人民币）:yi',
    'employeeCount:员工数:int',
    'stage:阶段',
    'confidence:可信度（0–100）:percent',
    'painPoints:痛点:list',
    note,
  ],
  affiliations: [
    'contactId:联系人:@contacts!',
    'companyId:关联公司:@companies',
    'organization:任职单位',
    'title:职务',
    'current:任职状态:tri',
    note,
  ],
  relationships: ['fromId:联系人或机构:@party!', 'toId:关联方:@party!', 'kind:关系依据:text!', note],
  needs: [...signal, 'due:需求截止日期:date', 'strictRegion:必须覆盖目标地区:bool'],
  resources: [
    ...signal,
    'availableFrom:可用起始日期:date',
    'fee:服务报价:money',
    'restricted:需合规复核:bool',
  ],
  tasks: [
    'title:要做的事:text!',
    owner,
    deal,
    'due:到期日:date',
    'status:状态:待办|完成!',
    'promise:已向对方承诺:bool',
    note,
  ],
  interactions: [
    owner + '!',
    deal,
    'date:日期:date!',
    'kind:互动类型:会面|电话|微信|邮件|互助|反馈|其他!',
    'notes:互动纪要:area!',
  ],
  introductions: [
    deal,
    'fromId:甲方:@party!',
    'toId:乙方:@party!',
    'left:甲方授权:' + grant + '!',
    'right:乙方授权:' + grant + '!',
    'scope:可披露范围',
    'expires:授权有效期至:date',
    'status:引荐状态:待授权|可以安排|已引荐|已会谈|已关闭!',
    note,
  ],
  deals: [
    'name:项目名称:text!',
    owner,
    'needId:来源需求:@needs',
    'resourceId:候选资源:@resources',
    'stage:阶段:' + stages.join('|') + '!',
    'decision:决策人',
    'nextStep:下一步',
    'hours:投入工时:money',
    'reason:暂停或未成交原因',
    'restricted:需合规复核:bool',
    'reviewed:已完成复核并确认可开展相应业务:bool',
    'reviewEvidence:复核依据及允许范围（涉及受监管业务时填写）:area',
    note,
  ],
  engagements: [
    deal + '!',
    'name:委托名称:text!',
    'payer:付款方:text!',
    'amount:约定总服务费:money!',
    'currency:币种:' + currency + '!',
    'date:签约日:date!',
    'notes:范围及验收条件:area!',
  ],
  milestones: ['name:交付物:text!', ...fee, 'status:状态:未交付|待验收|已验收!', 'due:付款截止日:date', note],
  payments: ['kind:类型:回款|退款!', ...fee, 'date:日期:date!', note],
  costs: ['kind:支出类型:直接成本|分成!', ...fee, 'date:日期:date!', note],
  inquiries: ['name:姓名', 'contact:联系方式', 'kind:类型', 'status:处理状态:待审核|已联系|已归档', note],
};
export const textValue = (v, t = '') =>
  t === 'yi' && v != null
    ? v / 1e8
    : Array.isArray(v)
      ? v.join('、')
      : typeof v === 'boolean'
        ? v
          ? '是'
          : '否'
        : (v ?? '');
export function field(spec, record, data) {
  const [k, name, desc = 'text'] = spec.split(':'),
    t = desc.replace(/!$/, ''),
    raw = record[k],
    v = textValue(raw, t);
  const attr = `name="${k}" ${desc.endsWith('!') ? 'required' : ''}`;
  const label = (html, wide = false) =>
    `<label class="${wide ? 'wide' : ''}"><span>${h(name)}${desc.endsWith('!') ? ' *' : ''}</span>${html}</label>`;
  if (t === 'bool')
    return `<label class="tick"><input type="checkbox" ${attr} ${raw ? 'checked' : ''}>${h(name)}</label>`;
  if (t === 'area') return label(`<textarea rows="3" ${attr}>${h(v)}</textarea>`, true);
  if (t.startsWith('@') || t.includes('|') || t === 'tri') {
    const rows = t.startsWith('@')
      ? (t === '@party' ? [...data.contacts, ...data.companies] : data[t.slice(1)]).map((x) => [
          x.id,
          display(x) + (x.organization ? ' · ' + x.organization : ''),
        ])
      : t === 'tri'
        ? [
            ['true', '现任'],
            ['false', '曾任'],
          ]
        : t.split('|').map((s) => [s, s]);
    if (raw != null && raw !== '' && !rows.some(([id]) => String(id) === String(raw))) rows.push([raw, raw]);
    return label(
      `<select ${attr}><option value="">请选择</option>${rows.map(([id, s]) => `<option value="${h(id)}" ${String(id) === String(raw) ? 'selected' : ''}>${h(s)}</option>`).join('')}</select>`,
    );
  }
  const num = ['int', 'money', 'percent', 'yi'].includes(t);
  return label(
    `<input ${attr} value="${h(v)}" type="${num ? 'number' : t === 'date' ? 'date' : 'text'}" ${t === 'list' ? 'placeholder="用顿号分隔"' : ''} ${num ? 'min="0" step="' + (t === 'int' ? 1 : t === 'yi' ? '0.00000001' : '0.01') + '"' : ''} ${t === 'percent' ? 'max="100"' : ''}>`,
  );
}
export function extract(form, specs) {
  const out = {};
  for (const spec of specs) {
    const [k, , desc = 'text'] = spec.split(':'),
      t = desc.replace(/!$/, ''),
      input = form.elements.namedItem(k);
    const v = input.value.trim();
    if (!v && desc.endsWith('!')) throw Error('请补充必填项');
    out[k] =
      t === 'list'
        ? split(v)
        : t === 'bool'
          ? input.checked
          : !v
            ? null
            : t === 'tri'
              ? v === 'true'
              : t === 'yi'
                ? Math.round(Number(v) * 1e8)
                : ['int', 'percent', 'money'].includes(t)
                  ? Number(v)
                  : v;
  }
  return out;
}
export function info(table, record, name) {
  return (fields[table] || [])
    .map((spec) => {
      const [k, label, desc = 'text'] = spec.split(':'),
        v = record[k];
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
      const text = desc.startsWith('@')
        ? name(v)
        : desc === 'tri'
          ? v
            ? '现任'
            : '曾任'
          : textValue(v, desc);
      return `<div><dt>${h(label)}</dt><dd>${h(text)}</dd></div>`;
    })
    .join('');
}
export const titleFor = (t) =>
  ({
    payments: '收款 / 退款',
    engagements: '收费委托',
    milestones: '交付节点',
    contacts: '联系人',
    relationships: '关系',
    costs: '支出',
    interactions: '互动',
    introductions: '引荐',
  })[t] || labels[t];
