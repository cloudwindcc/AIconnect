import { describe, expect, it } from 'vitest';
import Excel from 'exceljs';
import { parseImport, workbook } from '../src/domain/exchange.js';
import { empty } from '../src/domain/workspace.js';

const directory = () => ({
  ...empty(),
  contacts: [
    {
      id: 'p1',
      advisor: true,
      name: '甲',
      title: '经理',
      organization: '示例',
      capabilities: ['文字', '设计'],
      regions: ['东区'],
      industries: [],
      sourceText: '仅在备份出现',
    },
    { id: 'p2', advisor: false, name: '乙', phone: '007' },
  ],
  companies: [
    {
      id: 'c1',
      name: '示例',
      shortName: '例',
      revenue: 123456789,
      confidence: 0,
      employeeCount: null,
      painPoints: ['地区、交付'],
    },
    { id: 'c2', name: null, alias: '待补名称', revenue: null, confidence: null },
  ],
  affiliations: [
    { id: 'a1', contactId: 'p1', companyId: 'c1', current: true },
    { id: 'a2', contactId: 'p2', companyId: 'c1', current: null },
    { id: 'a3', contactId: 'p1', companyId: 'c2', current: false },
  ],
  needs: [{ id: 'n1', ownerId: 'c1', name: '查询、联系', amount: 0, currency: 'USD' }],
  resources: [{ id: 'r1', ownerId: 'c1', name: '提供甲、乙方案', tags: ['示例'], blocked: true }],
});
async function file(rows, title = '公司') {
  const book = new Excel.Workbook();
  book.addWorksheet(title).addRows(rows);
  return book.xlsx.writeBuffer();
}
function apply(changes, current = empty()) {
  for (const { table, record } of changes)
    current[table] = [...current[table].filter((r) => r.id !== record.id), record];
  return current;
}

describe('directory workbook', () => {
  it('preserves the requested columns, units, explicit zero and missing values', async () => {
    const data = directory();
    const buffer = await workbook(data);
    const book = new Excel.Workbook();
    await book.xlsx.load(buffer);
    const a = book.getWorksheet('顾问'),
      c = book.getWorksheet('公司');
    expect(a.getRow(1).values.slice(1, 7)).toEqual([
      '姓名',
      '头衔',
      '任职单位',
      '地区',
      '关键能力',
      '覆盖行业',
    ]);
    expect(c.getRow(1).values.slice(1, 14)).toEqual([
      '公司名称',
      '简称',
      '地区',
      '城市',
      '行业',
      '主营业务',
      '收入规模（亿人民币）',
      '员工数',
      '阶段',
      '需求',
      '资源',
      '痛点',
      '可信度',
    ]);
    expect(c.getCell('B2').value).toBe('例');
    expect(c.getCell('G2').value).toBeCloseTo(1.23456789, 8);
    expect(c.getCell('H2').value).toBeNull();
    expect(c.getCell('M2').value).toBe(0);
    expect(c.getCell('M3').value).toBeNull();
    expect(c.getCell('J2').value).toBe('查询、联系');
    expect(c.getCell('K2').value).toBe('提供甲、乙方案');
    expect(c.getCell('O2').value).toBe('甲\n乙');
    expect(c.getCell('O3').value).toBeNull();
    expect(c.autoFilter).toBeTruthy();
    expect(c.views[0].state).toBe('frozen');
    expect(JSON.stringify(a.getRow(2).values)).not.toContain('仅在备份出现');
    expect(await parseImport(buffer, 'x.XLSX', data)).toEqual({
      added: 0,
      updated: 0,
      changes: [],
      warnings: [],
    });
    const restored = apply((await parseImport(buffer, 'x.xlsx', empty())).changes);
    expect(restored.contacts).toHaveLength(2);
    expect(restored.companies).toHaveLength(2);
    expect(restored.affiliations).toHaveLength(3);
    expect(restored.resources).toHaveLength(1);
    expect(restored.needs).toHaveLength(1);
    expect((await parseImport(buffer, 'x.xlsx', restored)).changes).toHaveLength(0);
  });

  it('appends inline needs, resources and contacts only once and avoids synthetic defaults', async () => {
    const buffer = await file([
      ['公司名称', '简称', '需求', '资源', '联系人', '可信度', '员工数'],
      ['示例机构', '机构', '计划甲、计划乙', '服务甲', '丙', '  ', 0],
    ]);
    const parsed = await parseImport(buffer, 'd.xlsx');
    expect(parsed.added).toBe(6);
    const d = apply(parsed.changes);
    expect(d.companies[0]).toMatchObject({ shortName: '机构', employeeCount: 0 });
    for (const key of ['region', 'confidence', 'revenue', 'painPoints', 'industry', 'stage'])
      expect(d.companies[0][key]).toBeUndefined();
    expect(d.needs).toHaveLength(2);
    expect(d.affiliations[0].contactId).toBe(d.contacts[0].id);
    expect((await parseImport(buffer, 'd.xlsx', d)).added).toBe(0);
  });

  it('keeps existing properties, skips ambiguous identity, formula cells and invalid amounts with warnings', async () => {
    const data = directory();
    data.companies.push({ id: 'other', name: '示例' });
    const buffer = await file([
      ['公司名称', '公司ID', '收入规模（亿人民币）', '简称'],
      ['示例', null, 9, '重名'],
      ['示例', 'c1', '   ', '已改'],
      ['示例二', null, { formula: '1+2', result: 3 }],
      ['示例三', null, '$120'],
    ]);
    const p = await parseImport(buffer, 'd.xlsx', data);
    expect(p.warnings.length).toBe(3);
    expect(p.updated).toBe(1);
    expect(p.changes).toEqual([{ table: 'companies', record: { ...data.companies[0], shortName: '已改' } }]);
    expect(data.companies[0].shortName).toBe('例');
  });

  it('resolves individuals by exact name and organization and skips mismatched affiliations', async () => {
    const buffer = await file(
      [
        ['姓名', '任职单位', '头衔'],
        ['甲', '示例', '主管'],
        ['乙', '新机构', '代表'],
      ],
      '顾问',
    );
    const p = await parseImport(buffer, 'd.xlsx', directory());
    expect(p.warnings).toHaveLength(1);
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0].record).toMatchObject({
      id: 'p1',
      title: '主管',
      advisor: true,
      sourceText: '仅在备份出现',
    });
  });

  it('uses revised detail rows without re-adding stale names from summary cells', async () => {
    const data = directory();
    data.companies[0].revenue = 1;
    const book = new Excel.Workbook();
    await book.xlsx.load(await workbook(data));
    book.getWorksheet('需求').getCell('A2').value = '更新意向';
    book.getWorksheet('顾问').getCell('A2').value = '更名甲';
    const plan = await parseImport(await book.xlsx.writeBuffer(), 'd.xlsx', data);
    expect(plan.warnings).toEqual([]);
    expect(plan.added).toBe(0);
    expect(plan.updated).toBe(2);
  });

  it('keeps the active workbook free of references to archived records', async () => {
    const data = directory();
    data.companies[0].archived = true;
    const restored = apply((await parseImport(await workbook(data), 'd.xlsx')).changes);
    expect(restored.companies).toHaveLength(1);
    expect(restored.affiliations).toHaveLength(1);
    expect(restored.resources).toHaveLength(0);
    expect(restored.needs).toHaveLength(0);
  });
});

describe('workspace JSON', () => {
  const parse = (obj, current) =>
    parseImport(new TextEncoder().encode(JSON.stringify(obj)), 'test.json', current);
  it('restores full snapshots and merges batches without erasing unseen properties', async () => {
    const data = directory();
    const snapshot = await parse({ data, revision: 4 });
    expect(apply(snapshot.changes)).toEqual(data);
    expect((await parse(data, data)).changes).toHaveLength(0);
    const p = await parse({ companies: [{ id: 'c1', revenue: null, name: '新名' }] }, data);
    expect(p.changes[0].record).toEqual({ ...data.companies[0], name: '新名' });
  });

  it('rejects duplicate conflicts, invalid shape, orphaned links, and cross-currency payments', async () => {
    await expect(
      parse({
        contacts: [
          { id: 'x', name: '甲' },
          { id: 'x', name: '乙' },
        ],
      }),
    ).rejects.toThrow(/重复/);
    await expect(parse({ contacts: [{ id: 'x', regions: '地区' }] })).rejects.toThrow(/列表/);
    await expect(parse({ needs: [{ id: 'x', ownerId: 'missing' }] })).rejects.toThrow(/关联/);
    await expect(parse({ companies: [{ id: 'x' }], contacts: [{ id: 'x' }] })).rejects.toThrow(/冲突/);
    await expect(
      parse({
        deals: [{ id: 'd' }],
        engagements: [{ id: 'e', dealId: 'd', currency: 'USD' }],
        payments: [{ id: 'p', engagementId: 'e', kind: '回款', currency: 'CNY', amount: 100 }],
      }),
    ).rejects.toThrow(/币种/);
  });
});

it('imports a chamber list and contacts together, preserving overlapping roles and distinct member numbers', async () => {
  const book = new Excel.Workbook();
  book.addWorksheet('会员名册').addRows([
    ['会员姓名', '会员编号', '单位', '职务', '手机号', '电子邮箱'],
    ['示例甲', '001', '示例企业', '经理', '000001', 'member@example.test'],
    ['示例甲', '002', '另一家企业', '主管', '000002'],
  ]);
  book.addWorksheet('人脉').addRows([['姓名', '电话'], ['示例乙', '000003']]);
  const file = await book.xlsx.writeBuffer();
  const plan = await parseImport(file, 'chamber.xlsx', empty());
  expect(plan.warnings).toEqual([]);
  const records = apply(plan.changes);
  expect(records.contacts).toHaveLength(3);
  const members = records.contacts.filter((row) => row.member);
  expect(members.map((m) => m.memberNo)).toEqual(['001','002']);
  expect(members[0]).toMatchObject({
    name: '示例甲', phone: '000001', organization: '示例企业', email: 'member@example.test', title: '经理',
  });
  expect((await parseImport(file, 'chamber.xlsx', records)).changes).toHaveLength(0);
  members[0].advisor = true;
  const snapshot = await workbook(records);
  const restored = apply((await parseImport(snapshot, 'directory.xlsx', empty())).changes);
  expect(restored.contacts).toHaveLength(3);
  expect(restored.contacts.filter((r) => r.member)).toHaveLength(2);
  expect(restored.contacts.find((r) => r.memberNo === '001').advisor).toBe(true);
});
