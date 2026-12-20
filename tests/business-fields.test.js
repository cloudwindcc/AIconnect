import { expect, test } from 'vitest';
import Excel from 'exceljs';
import { onRequest } from '../functions/api/workspace.js';
import { verified } from '../functions/api/_gate.js';
import { openLocalDatabase } from '../server/sqlite.mjs';
import { parseImport, workbook } from '../src/domain/exchange.js';
import { empty } from '../src/domain/workspace.js';

function sample() {
  return {
    ...empty(),
    contacts: [{ id: 'p', name: '示例联系人', advisor: false }],
    companies: [
      { id: 'c1', name: '示例企业', businessUnits: ['研发', '国际贸易'] },
      { id: 'c2', name: '示例机构', businessUnits: ['投资'] },
    ],
    affiliations: [{ id: 'a', contactId: 'p', companyId: 'c1', current: true, businessUnit: '研发' }],
    needs: [{
      id: 'n', ownerId: 'p', name: '研发融资', companyId: 'c1', businessUnit: '研发',
      scenario: '融资投资', matchType: '资金匹配', capitalRole: '寻求资金', capitalStage: 'A 轮',
      amount: 2000, currency: 'HKD', strictRegion: true,
    }],
    resources: [{
      id: 'r', ownerId: 'c2', name: '早期投资', businessUnit: '投资', scenario: '融资投资',
      matchType: '资金匹配', capitalRole: '提供资金', capitalStage: 'A 轮', restricted: true,
      availableFrom: '2026-01-01', fee: 0,
    }],
  };
}

test('business units, ownership, capital direction, limits and pricing survive Excel and JSON', async () => {
  const data = sample();
  for (const [source, filename] of [[await workbook(data), 'units.xlsx'], [JSON.stringify(data), 'units.json']]) {
    const restored = empty();
    const plan = await parseImport(source, filename);
    for (const { table, record } of plan.changes) restored[table].push(record);
    expect(restored).toEqual(data);
    expect((await parseImport(source, filename, data)).changes).toHaveLength(0);
  }
});

test('same-named signals in different units remain distinct on repeat imports without record IDs', async () => {
  const book = new Excel.Workbook();
  book.addWorksheet('组织').addRows([['组织ID', '组织名称', '业务板块'], ['o', '测试商会', '会展、培训']]);
  book.addWorksheet('需求').addRows([
    ['名称', '归属ID', '板块', '场景', '匹配类型'],
    ['场地', 'o', '会展', '成本节约', '供需匹配'],
    ['场地', 'o', '培训', '销售增长', '资源匹配'],
  ]);
  const source = await book.xlsx.writeBuffer();
  const restored = empty();
  for (const { table, record } of (await parseImport(source, 'units.xlsx')).changes)
    restored[table].push(record);
  expect(restored.companies[0].businessUnits).toEqual(['会展', '培训']);
  expect(restored.needs.map((n) => n.businessUnit)).toEqual(['会展', '培训']);
  expect((await parseImport(source, 'units.xlsx', restored)).changes).toHaveLength(0);
});

test('import preview rejects malformed units, cross-company links and conflicting funding roles', async () => {
  for (const [table, change] of [
    ['companies', { id: 'c1', businessUnits: '研发' }],
    ['affiliations', { id: 'a', businessUnit: ['研发'] }],
    ['needs', { id: 'n', ownerId: 'c2', companyId: 'c1' }],
    ['needs', { id: 'n', companyId: 'c2' }],
    ['resources', { id: 'r', capitalRole: '寻求资金' }],
    ['needs', { id: 'n', scenario: '销售增长' }],
    ['resources', { id: 'r', matchType: '资源匹配' }],
  ]) {
    await expect(parseImport(JSON.stringify({ [table]: [change] }), 'units.json', sample())).rejects.toThrow();
  }
});

test('workspace validates post-batch appointments without blocking historical links after departure', async () => {
  const DB = openLocalDatabase(':memory:');
  const save = (revision, changes) => onRequest({
    request: new Request('https://example.test/api/workspace', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ revision, changes }),
    }),
    env: { DB },
    data: { [verified]: 'workspace-owner' },
  });
  try {
    const data = sample();
    const signal = (extra) => ({ table: 'needs', record: { ...data.needs[0], ...extra } });
    const changes = Object.entries(data).flatMap(([table, records]) => records.map((record) => ({ table, record })));
    expect((await save(0, changes.reverse())).status).toBe(200);
    expect((await save(1, [signal({ companyId: 'c2' })])).status).toBe(400);
    expect((await save(1, [signal({ capitalRole: '提供资金' })])).status).toBe(400);
    expect((await save(1, [signal({ companyId: 'missing' })])).status).toBe(400);
    const job = { table: 'affiliations', record: { ...data.affiliations[0], current: false } };
    expect((await save(1, [job])).status).toBe(200);
    expect((await save(2, [signal({ id: 'new' })])).status).toBe(400);
    expect((await save(2, [signal({ notes: '历史往来' })])).status).toBe(200);
  } finally {
    DB.close();
  }
});
