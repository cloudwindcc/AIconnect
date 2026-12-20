import { active, labels, split, uid } from './workspace.js';
import { businessValidator } from './business-fields.js';

// XLSX is an editable view of the directory. JSON also preserves historical
// records, private source notes, cash movements and the remaining tables.
const contact = [
  ['姓名', 'name', 18],
  ['头衔', 'title', 23],
  ['任职单位', 'organization', 30],
  ['地区', 'regions', 22, 'list'],
  ['关键能力', 'capabilities', 36, 'list'],
  ['覆盖行业', 'industries', 24, 'list'],
  ['联系人ID', 'id', 22],
  ['别名', 'alias', 18],
  ['电话', 'phone', 19],
  ['邮箱', 'email', 28],
  ['微信', 'wechat', 18],
  ['备注', 'notes', 44],
  ['暂停联系', 'noContact', 14, 'yesno'],
  ['回访间隔', 'cadence', 13],
  ['认识日期', 'metAt', 16],
  ['相识场合', 'source', 26],
  ['常用语言', 'language', 14],
  ['关系类别', 'group', 18],
  ['沟通偏好', 'preference', 25],
  ['网址', 'website', 28],
  ['地址', 'address', 30],
  ['会员编号', 'memberNo', 19],
  ['是否会员', 'member', 12, 'yesno'],
];
const company = [
  ['公司名称', 'name', 28],
  ['简称', 'shortName', 16],
  ['地区', 'region', 16],
  ['城市', 'city', 15],
  ['行业', 'industry', 23],
  ['主营业务', 'mainBusiness', 32],
  ['收入规模（亿人民币）', 'revenue', 23, 'yi'],
  ['员工数', 'employeeCount', 13, 'count'],
  ['阶段', 'stage', 16],
  ['需求', '_needs', 36],
  ['资源', '_resources', 36],
  ['痛点', 'painPoints', 30, 'list'],
  ['可信度', 'confidence', 13, 'score'],
  ['公司ID', 'id', 22],
  ['联系人', '_contacts', 22],
  ['别名', 'alias', 18],
  ['备注', 'notes', 44],
  ['业务板块', 'businessUnits', 36, 'list'],
];
const affiliation = [
  ['联系人', '_contact', 21],
  ['任职单位', 'organization', 30],
  ['头衔', 'title', 22],
  ['在任', 'current', 12, 'yesno'],
  ['联系人ID', 'contactId', 22],
  ['公司ID', 'companyId', 22],
  ['任职ID', 'id', 22],
  ['备注', 'notes', 34],
  ['业务板块', 'businessUnit', 24],
];
const signal = [
  ['名称', 'name', 32],
  ['归属', '_owner', 22],
  ['标签', 'tags', 28, 'list'],
  ['地区', 'regions', 20, 'list'],
  ['状态', 'status', 16],
  ['金额', 'amount', 20, 'number'],
  ['币种', 'currency', 12],
  ['阶段', 'stage', 16],
  ['截止日期', 'due', 16],
  ['有效期至', 'expires', 16],
  ['归属ID', 'ownerId', 22],
  ['记录ID', 'id', 22],
  ['备注', 'notes', 44],
  ['暂停调用', 'blocked', 14, 'yesno'],
  ['公司ID', 'companyId', 22],
  ['业务板块', 'businessUnit', 24],
  ['业务场景', 'scenario', 16],
  ['匹配类型', 'matchType', 16],
  ['资金角色', 'capitalRole', 16],
  ['融资阶段', 'capitalStage', 16],
];
const sheets = [
  ['会员', 'contacts', contact],
  ['顾问', 'contacts', contact],
  ['公司', 'companies', company],
  ['其他人脉', 'contacts', contact],
  ['任职', 'affiliations', affiliation],
  ['需求', 'needs', [...signal, ['必须覆盖目标地区', 'strictRegion', 21, 'yesno']]],
  ['资源', 'resources', [
    ...signal,
    ['可用起始日期', 'availableFrom', 16],
    ['服务报价', 'fee', 20, 'number'],
    ['需合规复核', 'restricted', 16, 'yesno'],
  ]],
];
const norm = (value) =>
  String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
const blank = (value) => value == null || (typeof value === 'string' && !value.trim());
const nameOf = (item) => item?.name || item?.alias || '';
const joined = (names) => [...new Set(names.filter(Boolean))].join('\n');
const excel = async () => new (await import('exceljs')).default.Workbook();

function projections(data) {
  const parties = new Map([...data.companies, ...data.contacts].map((r) => [r.id, nameOf(r)]));
  const names = (table, id) => joined(data[table].filter((x) => x.ownerId === id).map((x) => x.name));
  return (table, row) => {
    if (table === 'companies')
      return {
        ...row,
        _needs: names('needs', row.id),
        _resources: names('resources', row.id),
        _contacts: joined(
          data.affiliations
            .filter((a) => a.companyId === row.id && a.current !== false)
            .map((a) => parties.get(a.contactId)),
        ),
      };
    if (table === 'affiliations') return { ...row, _contact: parties.get(row.contactId) };
    return { ...row, _owner: parties.get(row.ownerId) };
  };
}

export async function workbook(data) {
  const book = await excel();
  const visible = active(data);
  const available = new Set([...visible.contacts, ...visible.companies].map((x) => x.id));
  // Keep the live-directory export self-contained when a party was archived.
  visible.affiliations = visible.affiliations.filter(
    (x) => available.has(x.contactId) && (!x.companyId || available.has(x.companyId)),
  );
  for (const key of ['needs', 'resources'])
    visible[key] = visible[key].filter((x) => available.has(x.ownerId) && (!x.companyId || available.has(x.companyId)));
  const project = projections(visible);
  for (const [title, table, fields] of sheets) {
    const sheet = book.addWorksheet(title, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
    sheet.columns = fields.map(([header, key, width]) => ({ header, key, width }));
    for (const item of visible[table]) {
      // A person can be both a member and an advisor. Export once, with both flags preserved.
      if (table === 'contacts' && title !== (item.advisor ? '顾问' : item.member ? '会员' : '其他人脉')) continue;
      const record = project(table, item);
      sheet.addRow(
        fields.map(([, key, , type]) => {
          const value = record[key];
          if (blank(value)) return null;
          if (type === 'list') return split(value).join('\n') || null;
          if (type === 'yi') return value / 1e8;
          if (type === 'yesno') return value ? '是' : '否';
          // Never let a JSON object become a formula or hyperlink in ExcelJS.
          return typeof value === 'number' ? value : String(value);
        }),
      );
    }
    sheet.autoFilter = 'A1:' + sheet.getCell(sheet.rowCount, fields.length).address;
    sheet.eachRow((row, number) => {
      let lines = 1;
      row.eachCell({ includeEmpty: true }, (cell, column) => {
        const [, , width, type] = fields[column - 1];
        const header = number === 1;
        cell.font = {
          name: 'Microsoft YaHei',
          size: 10,
          bold: header || column === 1,
          color: { argb: header ? 'FFFFFFFF' : 'FF183B45' },
        };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: header ? 'FF125864' : number % 2 ? 'FFF0F7F6' : 'FFFFFFFF' },
        };
        cell.alignment = { vertical: 'middle', wrapText: true, indent: 1 };
        if (!header && (type === 'yi' || type === 'number')) cell.numFmt = '#,##0.00######';
        lines = Math.max(
          lines,
          cell.text.split('\n').reduce((n, s) => n + Math.max(1, Math.ceil((s.length * 2) / (width - 2))), 0),
        );
      });
      row.height = number === 1 ? 32 : Math.min(400, lines * 17 + 12);
    });
  }
  return book.xlsx.writeBuffer();
}

function readCell(cell, type) {
  const value = cell.value;
  if (blank(value)) return;
  if (value instanceof Date) {
    if (type) throw Error('无效的日期格式');
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object' && !value.richText && !value.hyperlink)
    throw Error('包含公式或错误值，请粘贴为值');
  const text = cell.text.trim();
  if (!text) return;
  if (type === 'list')
    return text.includes('\n')
      ? text
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
      : split(text);
  if (type === 'yesno') {
    if (/^(是|在任|true|1)$/i.test(text)) return true;
    if (/^(否|离任|false|0)$/i.test(text)) return false;
    throw Error('此列应填是、否或留空');
  }
  if (!type) return text;
  if (typeof value !== 'number' && !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text))
    throw Error('数字或金额格式无效');
  const n = Number(text.replaceAll(',', ''));
  const result = type === 'yi' ? Math.round(n * 1e8) : n;
  if (
    !Number.isFinite(n) ||
    n < 0 ||
    result > Number.MAX_SAFE_INTEGER ||
    (type === 'count' && !Number.isInteger(n)) ||
    (type === 'score' && n > 100)
  )
    throw Error('数字超出范围');
  return result;
}

function decodeSheet(sheet, fields, warnings) {
  const headers = new Map();
  sheet.getRow(1).eachCell((cell, index) => {
    const alias = {
      ID: 'id',
      顾问ID: 'id',
      '年收入（亿人民币）': 'revenue',
      顾问姓名: 'name',
      '国家/地区': 'region',
      国家或地区: 'region',
      联系人姓名: fields === contact ? 'name' : '_contacts',
      板块: fields === company ? 'businessUnits' : 'businessUnit',
      场景: 'scenario', 匹配方式: 'matchType', 资本阶段: 'capitalStage',
      企业ID: fields === company ? 'id' : 'companyId',
      组织ID: fields === company ? 'id' : 'companyId',
      ...(fields === company ? { 企业名称: 'name', 组织名称: 'name', 企业或组织名称: 'name' } : {}),
      ...(fields === contact ? {
        会员姓名: 'name', 会员号: 'memberNo', 会员ID: 'memberNo', 职务: 'title',
        所在单位: 'organization', 单位: 'organization', 公司名称: 'organization', 公司: 'organization',
        手机: 'phone', 手机号: 'phone', 手机号码: 'phone', 联系电话: 'phone', 电子邮箱: 'email',
      } : {}),
    };
    const field =
      fields.find(([title]) => norm(title) === norm(cell.text)) ||
      fields.find(([, key]) => key === alias[cell.text.trim()]);
    if (!field) return;
    if (headers.has(field[1])) throw Error(sheet.name + ' 中列名重复，请核对首行');
    headers.set(field[1], { index, type: field[3] });
  });
  const rows = [];
  sheet.eachRow((row, n) => {
    if (n === 1) return;
    const at = sheet.name + ' 第 ' + n + ' 行';
    const record = {};
    try {
      for (const [key, { index, type }] of headers) {
        const value = readCell(row.getCell(index), type);
        if (value !== undefined) record[key] = value;
      }
      if (Object.keys(record).length) rows.push({ at, record });
    } catch (error) {
      warnings.push(at + '：' + error.message + '，已跳过');
    }
  });
  return rows;
}

const invalidKey = (id) =>
  typeof id !== 'string' ||
  !id.trim() ||
  id.length > 200 ||
  /[\x00-\x1f]/.test(id) ||
  ['__proto__', 'constructor', 'prototype'].includes(id);

function checkShape(table, record) {
  if (
    !record ||
    typeof record !== 'object' ||
    invalidKey(record.id) ||
    ['__proto__', 'constructor', 'prototype'].some((k) => Object.hasOwn(record, k))
  )
    throw Error(labels[table] + '包含无效 ID 或字段');
  for (const key of ['tags', 'regions', 'industries', 'capabilities', 'painPoints', 'stages']) {
    if (
      record[key] != null &&
      (!Array.isArray(record[key]) || record[key].some((x) => typeof x !== 'string'))
    )
      throw Error(labels[table] + '的 ' + key + ' 需要字符串列表');
  }
  for (const key of ['amount', 'revenue', 'employeeCount', 'confidence']) {
    if (record[key] != null && (!Number.isFinite(record[key]) || record[key] < 0))
      throw Error(labels[table] + '的 ' + key + ' 数值无效');
  }
  for (const key of ['archived', 'current', 'advisor', 'member', 'noContact', 'blocked']) {
    if (record[key] != null && typeof record[key] !== 'boolean')
      throw Error(labels[table] + '的 ' + key + ' 需要布尔值');
  }
  for (const key of [
    'name',
    'alias',
    'memberNo',
    'title',
    'organization',
    'notes',
    'status',
    'currency',
    'date',
    'expires',
    'due',
  ]) {
    if (record[key] != null && typeof record[key] !== 'string')
      throw Error(labels[table] + '的 ' + key + ' 需要文字');
  }
}

function checkLinks({ table, record }, index) {
  const required = {
    affiliations: ['contactId'],
    relationships: ['fromId', 'toId'],
    introductions: ['fromId', 'toId'],
    engagements: ['dealId'],
    milestones: ['engagementId'],
    payments: ['engagementId'],
    costs: ['engagementId'],
    matches: ['needId', 'resourceId'],
  };
  const refs = {
    contactId: 'contacts',
    companyId: 'companies',
    needId: 'needs',
    resourceId: 'resources',
    dealId: 'deals',
    engagementId: 'engagements',
  };
  const party = (id) => index.contacts.has(id) || index.companies.has(id);
  const fail = (message) => {
    throw Error(labels[table] + ' ' + record.id + ' ' + message);
  };
  for (const key of required[table] || []) if (!record[key]) fail('缺少关联 ' + key);
  for (const [key, target] of Object.entries(refs))
    if (record[key] && !index[target].has(record[key])) fail('找不到关联 ' + key);
  for (const key of ['ownerId', 'fromId', 'toId'])
    if (record[key] && !party(record[key])) fail('找不到关联 ' + key);
  if (record.fromId && record.toId === record.fromId) fail('双方不能相同');
  if (
    record.engagementId &&
    record.currency &&
    index.engagements.get(record.engagementId)?.currency !== record.currency
  )
    fail('币种必须和委托一致');
  if (table === 'payments' || table === 'costs') {
    const allowed = table === 'payments' ? ['回款', '退款'] : ['分成', '直接成本'];
    if (!allowed.includes(record.kind) || !(record.amount > 0) || !/^[A-Z]{3}$/.test(record.currency || ''))
      fail('收支类别、金额或币种无效');
  }
}

// Work against a copy. The caller must preview and explicitly submit changes.
function preview(current) {
  const tables = Object.keys(labels);
  const index = Object.fromEntries(tables.map((k) => [k, new Map((current[k] || []).map((x) => [x.id, x]))]));
  const previousSignals = { needs: new Map(index.needs), resources: new Map(index.resources) };
  const seen = new Set(),
    changes = [],
    warnings = [];
  const rows = (table) => Array.from(index[table].values());
  let added = 0,
    updated = 0;
  function put(table, input) {
    checkShape(table, input);
    const id = input.id;
    if (
      (table === 'contacts' && index.companies.has(id)) ||
      (table === 'companies' && index.contacts.has(id))
    )
      throw Error('联系人和公司 ID 冲突');
    const old = index[table].get(id);
    const record = { ...old, ...input };
    // A missing cell or a null-valued partial import must not erase private data.
    if (old)
      for (const key of Object.keys(old)) {
        if (!blank(old[key]) && (blank(record[key]) || (Array.isArray(record[key]) && !record[key].length)))
          record[key] = old[key];
      }
    const key = table + '/' + id;
    const equal = old && JSON.stringify(record) === JSON.stringify(old);
    if (seen.has(key) && !equal) throw Error(labels[table] + ' ID 重复且内容冲突，请先核对');
    seen.add(key);
    if (equal) return;
    index[table].set(id, record);
    changes.push({ table, record });
    if (old) updated++;
    else added++;
  }
  return {
    index,
    rows,
    warnings,
    put,
    finish() {
      if (changes.length > 10000) throw Error('每批最多 10000 条变更');
      const validateBusiness = businessValidator(index);
      for (const change of changes) {
        checkLinks(change, index);
        const { table, record } = change;
        const error = validateBusiness(table, record, previousSignals[table]?.get(record.id));
        if (error) throw Error(labels[table] + ' ' + record.id + ' ' + error);
      }
      return { changes, warnings, added, updated };
    },
  };
}

function resolve(table, row, rows) {
  if (row.id) return row.id;
  const same = (a, b) => norm(a) === norm(b);
  if (table === 'contacts' && row.memberNo) {
    const members = rows(table).filter((x) => same(x.memberNo, row.memberNo));
    if (members.length) {
      const [match] = members;
      return members.length === 1 && !match.archived && same(match.name, row.name) ? match.id : null;
    }
  }
  const compare = (x) => {
    if (table === 'affiliations')
      return (
        x.contactId === row.contactId &&
        (row.companyId ? x.companyId === row.companyId : same(row.organization, x.organization)) &&
        same(x.title, row.title) &&
        (!row.businessUnit || same(x.businessUnit, row.businessUnit))
      );
    if (table === 'needs' || table === 'resources')
      return x.ownerId === row.ownerId && same(x.name, row.name) &&
        (!row.companyId || row.companyId === x.companyId) &&
        ['businessUnit', 'scenario', 'matchType', 'capitalRole', 'capitalStage']
          .every((key) => !row[key] || same(x[key], row[key]));
    if (table === 'contacts' && row.memberNo && x.memberNo) return false;
    return same(x.name, row.name);
  };
  let hits = rows(table).filter(compare);
  if (table === 'contacts' && row.organization && hits.length) {
    const matching = hits.filter((x) => same(x.organization, row.organization));
    if (!matching.length) return null;
    hits = matching;
  }
  if (hits.length > 1 || hits[0]?.archived) return null;
  return hits[0]?.id || uid();
}

async function xlsxRows(buffer, plan) {
  const { index, rows, warnings, put } = plan;
  const book = await excel();
  await book.xlsx.load(buffer);
  const companies = [];
  const before = projections(active(Object.fromEntries(Object.keys(labels).map((k) => [k, rows(k)]))));
  let recognized = false;
  for (const [title, table, fields] of sheets) {
    const sheet = book.worksheets.find((s) =>
      [
        title,
        title + '数据库',
        title + '库',
        ...(title === '顾问' ? ['advisors']
          : title === '其他人脉' ? ['联系人', '人脉', 'contacts']
          : title === '会员' ? ['会员名册', '会员名单', '会员表', 'members']
          : title === '公司' ? ['企业', '组织', '企业或组织', '企业与组织', table] : [table]),
      ].includes(s.name),
    );
    if (!sheet) continue;
    recognized = true;
    for (const { at, record: row } of decodeSheet(sheet, fields, warnings)) {
      const { _needs, _resources, _contacts, _contact, _owner, ...record } = row;
      if (title === '顾问') record.advisor = true;
      if (title === '会员') record.member = true;
      if (!row.id && (table === 'affiliations' ? !row.contactId : !row.name)) {
        warnings.push(at + ' 缺少名称或标识，已跳过');
        continue;
      }
      if ((table === 'needs' || table === 'resources') && !row.ownerId && !index[table].has(row.id)) {
        warnings.push(at + ' 缺少归属 ID，已跳过');
        continue;
      }
      const id = resolve(table, record, rows);
      if (!id) {
        warnings.push(at + ' 存在同名或已归档记录，请填写 ID，已跳过');
        continue;
      }
      const old = index[table].get(id);
      if (!old && table === 'contacts' && title !== '顾问') record.advisor = false;
      for (const key of Object.keys(record)) {
        if (
          Array.isArray(old?.[key]) &&
          Array.isArray(record[key]) &&
          split(old[key].join('\n')).join('\n') === split(record[key].join('\n')).join('\n')
        )
          delete record[key];
      }
      if (!index[table].has(id) && !record.name && table !== 'affiliations' && !record.alias) {
        warnings.push(at + ' 缺少名称，已跳过');
        continue;
      }
      put(table, { ...record, id });
      if (table === 'companies')
        companies.push({ id, at, _needs, _resources, _contacts, summary: before(table, { id }) });
    }
  }
  if (!recognized) throw Error('请使用会员、顾问、公司、其他人脉、任职、需求或资源工作表');

  // Explicit detail rows take precedence. Summary cells can append entries
  // without replacing old project history or creating extra contacts.
  for (const { id, at, _needs, _resources, _contacts, summary } of companies) {
    const company = index.companies.get(id);
    for (const [table, value] of [
      ['needs', _needs],
      ['resources', _resources],
      ['contacts', _contacts],
    ]) {
      if (!value || value === summary['_' + table]) continue;
      const details =
        table === 'contacts'
          ? rows('affiliations')
              .filter((r) => r.companyId === id)
              .map((r) => nameOf(index.contacts.get(r.contactId)))
          : rows(table)
              .filter((r) => r.ownerId === id)
              .map((r) => r.name);
      const lines = value
        .split(/\r?\n/)
        .flatMap((v) => (details.some((x) => norm(x) === norm(v)) ? [v] : split(v)));
      for (const name of new Set(lines)) {
        if (details.some((x) => norm(x) === norm(name))) continue;
        if (table !== 'contacts') {
          put(table, { id: uid(), ownerId: id, name, tags: [], regions: [], status: '待核实' });
        } else {
          const person = { name, organization: company.name };
          const contactId = resolve('contacts', person, rows);
          if (!contactId) {
            warnings.push(at + ' 联系人可能重名，请在任职表指定 ID，已跳过该关联');
            continue;
          }
          if (!index.contacts.has(contactId)) put('contacts', { id: contactId, ...person, advisor: false });
          put('affiliations', {
            id: uid(),
            companyId: id,
            contactId,
            organization: company.name,
            current: null,
          });
        }
        details.push(name);
      }
    }
  }
}

export async function parseImport(buffer, filename, current = {}) {
  const plan = preview(current);
  if (/\.xlsx$/i.test(filename)) await xlsxRows(buffer, plan);
  else if (/\.json$/i.test(filename)) {
    const parsed = JSON.parse(typeof buffer === 'string' ? buffer : new TextDecoder().decode(buffer));
    const data = parsed?.data ?? parsed;
    if (!data || !Object.keys(labels).some((k) => Object.hasOwn(data, k)))
      throw Error('无法识别工作空间 JSON');
    for (const [table, records] of Object.entries(data)) {
      if (!Object.hasOwn(labels, table)) {
        plan.warnings.push('忽略未知数据表 ' + table);
        continue;
      }
      if (!Array.isArray(records)) throw Error(labels[table] + ' 应为记录列表');
      for (const record of records) plan.put(table, record);
    }
  } else throw Error('请选择 XLSX 或 JSON 文件');
  return plan.finish();
}
