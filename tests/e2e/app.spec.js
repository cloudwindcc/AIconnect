import { expect, test as base } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from '../../server/local.mjs';
import { scanCards } from '../business-card.browser.mjs';

const test = base.extend({
  site: async ({ page }, use) => {
    const home = mkdtempSync(join(tmpdir(), 'hub-e2e-')),
      key = randomBytes(32).toString('hex');
    writeFileSync(join(home, 'key'), key, { mode: 0o600 });
    const server = createServer({ home, dist: resolve('dist') });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const api = async (changes) => {
      const res = await page.request.fetch(url + '/api/workspace', {
        method: changes ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + key },
        data: changes ? { changes, revision: 0 } : undefined,
      });
      expect(res.ok()).toBeTruthy();
      return (await res.json()).data;
    };
    try {
      await page.goto(url);
      await use({ api, url, key });
      expect(errors).toEqual([]);
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      rmSync(home, { recursive: true, force: true });
    }
  },
});
const login = async (page, key) => {
  await page.locator('[data-act=login]').click();
  await page.locator('[data-act=key-login]').click();
  await page.locator('[name=key]').fill(key);
  await page.locator('#edit button[type=submit]').click();
  await expect(page.locator('.heading')).toContainText('今日工作台');
};
async function go(page, id) {
  const menu = page.locator('#side');
  if (!(await menu.isVisible())) await page.locator('[data-act=menu].mobile').click();
  await menu.locator('[data-id="' + id + '"]').click();
}
const submit = async (page) => page.locator('#edit button[type=submit]').click();
const fits = async (page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();

test('邮箱和手机账号分开导入会员，同一浏览器切换后仅显示和导出各自的资料', async ({ page, site }) => {
  test.setTimeout(45000);
  const accounts = [
    { identifier: 'member@example.test', name: '邮箱账号会员' },
    { identifier: '51234567', name: '香港手机账号会员' },
    { identifier: '13800000000', name: '内地手机账号会员' },
  ];
  const lock = async () => {
    await page.locator('#view [data-act=lock]').click();
    await expect(page.locator('[data-act=login]')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('账号会员');
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  };
  const signIn = async ({ identifier, password, code }) => {
    await page.locator('[data-act=login]').click();
    if (code) {
      await page.locator('[data-act=activate]').click();
      await page.fill('#panel [name=code]', code);
    }
    await expect(page.locator('#phone-hint')).toContainText('均无需加区号');
    await page.fill('#panel [name=identifier]', identifier);
    await page.fill('#panel [name=password]', password);
    await fits(page);
    await submit(page);
    await expect(page.locator('.heading')).toContainText('今日工作台');
    await expect(page.locator('#side .account b')).toHaveText(identifier);
    await go(page, 'contacts');
    await expect(page.locator('#records .record')).toHaveCount(code ? 0 : 1);
  };
  // Identical record IDs in different workspaces must not overwrite one another.
  const owner = { id: 'p1', name: '业主专属联系人' };
  const ownerLogin = { identifier: 'owner@example.test', password: randomBytes(16).toString('hex') + 'Aa7!' };
  await site.api([{ table: 'contacts', record: owner }]);
  await login(page, site.key);
  await go(page, 'settings');
  await page.locator('[data-act=bind-owner]').click();
  await page.fill('#panel [name=identifier]', ownerLogin.identifier);
  await page.fill('#panel [name=password]', ownerLogin.password);
  await submit(page);
  await expect(page.locator('#panel')).not.toBeVisible();
  for (const account of accounts) {
    await page.locator('[data-act=invite]').click();
    await page.fill('#panel [name=identifier]', account.identifier);
    await submit(page);
    await expect(page.locator('#invite-code')).toBeVisible();
    await expect(page.locator('#panel .key-login b')).toHaveText(account.identifier);
    account.code = await page.inputValue('#invite-code');
    expect(account.code).toBeTruthy();
    account.password = randomBytes(16).toString('hex') + 'Aa7!';
    await fits(page);
    await page.keyboard.press('Escape');
  }
  await lock();
  for (const account of accounts) {
    await signIn(account);
    await go(page, 'settings');
    await expect(page.locator('[data-act=invite], [data-act=bind-owner]')).toHaveCount(0);
    const contacts = [{ id: 'p1', name: account.name, member: true, memberNo: '0001' }];
    await page.locator('#restore').setInputFiles({
      name: 'members.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ contacts })),
    });
    await expect(page.locator('#panel .preview')).toContainText(account.name);
    await submit(page);
    await expect(page.locator('#panel')).not.toBeVisible();
    await lock();
  }
  for (const { identifier, password, name } of accounts) {
    await signIn({ identifier, password });
    await page.locator('[data-act=tab][data-id=members]').click();
    await expect(page.locator('#records .record')).toContainText(name);
    await expect(page.locator('#records .record')).toContainText('0001');
    await fits(page);
    await go(page, 'settings');
    const download = page.waitForEvent('download');
    await page.locator('[data-act=backup]').click();
    const backup = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
    expect(backup.data.contacts.map((row) => row.name)).toEqual([name]);
    expect(JSON.stringify(backup)).not.toMatch(/hub1_|业主专属联系人/);
    await lock();
  }
  await signIn(ownerLogin);
  await expect(page.locator('#records .record')).toContainText(owner.name);
  await go(page, 'settings');
  await expect(page.locator('[data-act=invite]')).toBeVisible();
  await expect(page.locator('[data-act=bind-owner]')).toHaveCount(0);
  expect((await site.api()).contacts).toEqual([owner]);
});

test('public inquiry stays private, explicit lock, empty workspace, quick capture and reminder', async ({
  site,
  page,
}, info) => {
  await fits(page);
  await page.screenshot({ path: info.outputPath('public.png'), fullPage: true });
  await page.locator('[data-id=提交需求]').click();
  await page.fill('[name=name]', 'Example');
  await page.fill('[name=contact]', 'demo@example.test');
  await page.fill('[name=notes]', 'Test inquiry');
  await submit(page);
  await expect(page.locator('#panel')).not.toBeVisible();
  await login(page, site.key);
  expect((await site.api()).inquiries).toHaveLength(1);
  expect((await site.api()).contacts).toHaveLength(0);
  await page.locator('.top [data-act=quick]').click();
  await page.fill(
    '[name=note]',
    '广州工业自动化公司的陈总想找泰国经销商，市场预算60万元，我答应周三前回复。',
  );
  await page.getByText('本地解析', { exact: true }).click();
  await expect(page.locator('[name=budget]')).toHaveValue('600000');
  await submit(page);
  await expect(page.locator('.task')).toBeVisible();
  await page.locator('[data-act=toggle]').click();
  await expect(page.locator('.task')).toHaveCount(0);
  const d = await site.api();
  expect(d.needs[0].amount).toBe(600000);
  expect(d.tasks[0].status).toBe('完成');
  expect(d.contacts[0].name).toBe('陈总');
  await go(page, 'settings');
  await page.locator('#view [data-act=lock]').click();
  await expect(page.locator('body')).not.toContainText('陈总');
});
test('名片复用同一机构与多个联系人', async ({ page, site }) => {
  await login(page, site.key);
  await scanCards(page);
  const d = await site.api();
  expect(d.companies).toHaveLength(1);
  expect(d.contacts.map((x) => x.name).sort()).toEqual(['Person 1', 'Person 2']);
  expect(d.affiliations).toHaveLength(2);
  expect(d.deals).toHaveLength(0);
  await go(page, 'contacts');
  await page.locator('[data-act=view]').first().click();
  await expect(page.locator('#panel script')).toHaveCount(0);
});
test('dashboard, graph, search, matching, project and receipt', async ({ site, page }, info) => {
  const changes = [];
  const add = (table, record) => changes.push({ table, record });
  for (let i = 0; i < 12; i++) {
    add('contacts', {
      id: 'p' + i,
      name: '伙伴 ' + (i + 1),
      advisor: i % 2 === 0,
      organization: '测试机构',
      regions: ['华南'],
    });
    add('companies', { id: 'c' + i, name: '示例企业 ' + (i + 1), industry: '智能制造' });
    add('affiliations', {
      id: 'a' + i,
      companyId: 'c' + i,
      contactId: 'p' + i,
      organization: '测试机构',
      current: true,
    });
    if (i < 6)
      add('tasks', {
        id: 't' + i,
        title: [
          '确认渠道合作伙伴的产品要求',
          '回复拓展方案',
          '整理会议资料',
          '安排一次客户访谈',
          '沟通采购需求',
          '确认服务范围',
        ][i],
        ownerId: 'p' + i,
        status: '待办',
      });
  }
  for (let i = 0; i < 4; i++) {
    add('needs', {
      id: 'n' + i,
      ownerId: 'c' + i,
      name: '寻找海外营销伙伴',
      tags: ['海外营销'],
      status: '已陈述',
    });
    add('resources', {
      id: 'r' + i,
      ownerId: 'p' + (i + 5),
      name: '数字营销及品牌策划',
      tags: ['海外营销'],
      status: '已确认',
    });
  }
  await site.api(changes);
  await login(page, site.key);
  await fits(page);
  await page.screenshot({ path: info.outputPath('home.png') });
  for (const id of [
    'contacts',
    'companies',
    'resources',
    'needs',
    'assistant',
    'inquiries',
    'tasks',
    'finance',
    'graph',
    'matches',
  ]) {
    await go(page, id);
    await fits(page);
    if (id === 'graph') {
      await expect(page.locator('.hg-node')).toHaveCount(24);
      await page.screenshot({ path: info.outputPath('graph.png') });
      await page.locator('.hg-filter').selectOption('expert');
      await expect(page.locator('.hg-node')).toHaveCount(6);
    }
    if (id === 'assistant') {
      await page.fill('#ask', '海外营销');
      await expect(page.locator('#answers')).toContainText('营销');
    }
  }
  await page.locator('[data-act=match]').first().click();
  await page.locator('[data-act=convert]').click();
  await submit(page);
  await expect(page.locator('#panel')).not.toBeVisible();
  expect((await site.api()).deals).toHaveLength(1);
  await go(page, 'finance');
  await page.locator('.heading [data-table=engagements]').click();
  await page.selectOption('[name=dealId]', { index: 1 });
  await page.fill('[name=name]', '商务委托');
  await page.fill('[name=amount]', '5000');
  await page.fill('[name=payer]', '测试客户');
  await page.fill('[name=notes]', '双向引荐');
  await page.selectOption('[name=currency]', 'HKD');
  await submit(page);
  await expect(page.locator('#panel')).not.toBeVisible();
  await page.locator('.heading [data-table=payments]').click();
  await page.selectOption('[name=engagementId]', { index: 1 });
  await page.fill('[name=amount]', '2000');
  await submit(page);
  await expect(page.locator('#panel')).not.toBeVisible();
  await expect(page.locator('.figures')).toContainText('2,000');
  await go(page, 'settings');
  const file = page.waitForEvent('download', { timeout: 6000 });
  await page.locator('[data-act=sheet]').click();
  expect((await file).suggestedFilename()).toContain('.xlsx');
});

test('one-key login and opt-in generation with sources, task drafts, and lock', async ({
  page,
  site,
}, info) => {
  await site.api([
    { table: 'contacts', record: { id: 'contact', name: '样例顾问' } },
    { table: 'resources', record: { id: 'offer', name: '样例营销服务', ownerId: 'contact' } },
  ]);
  const calls = [];
  await page.route('**/api/analysis', async (route) => {
    const body = route.request().postDataJSON();
    calls.push(body.mode);
    if (body.mode === 'note')
      return route.fulfill({ json: { draft: { name: '样例顾问', need: '渠道验证' } } });
    await route.fulfill({
      json: {
        model: '@cf/test/model',
        count: body.mode === 'standalone' ? 0 : 1,
        summary: '先验证营销需求，再确定合作方式。',
        ideas: [
          {
            title: '海外营销试点',
            why: '有营销资源线索',
            verify: '需确认交付区域。',
            action: '准备需求访谈',
            refs:
              body.mode === 'standalone'
                ? []
                : [{ id: 'offer', table: 'resources', label: '样例营销服务', ownerId: 'contact' }],
          },
        ],
      },
    });
  });
  await page.goto(site.url + '/#workspace');
  await expect(page.locator('#panel [name=identifier]')).toBeVisible();
  await page.screenshot({ path: info.outputPath('signin.png') });
  await page.locator('[data-act=key-login]').click();
  await expect(page.locator('[name=key]')).toBeFocused();
  await expect(page.locator('#panel input')).toHaveCount(1);
  await page.locator('[name=key]').fill('x'.repeat(64));
  await page.keyboard.press('Enter');
  await expect(page.locator('#error')).toContainText('密钥');
  await page.locator('[name=key]').fill(site.key);
  await page.keyboard.press('Enter');
  await expect(page.locator('.heading')).toContainText('今日工作台');
  await page.locator('[data-act=priority-ai]').click();
  await expect(page.locator('#ai-panel')).toContainText('海外营销试点');
  await page.keyboard.press('Escape');
  await go(page, 'assistant');
  await page.fill('#ask', '海外营销');
  expect(calls).toEqual(['priority']);
  await page.keyboard.press('Enter');
  await expect(page.locator('#ai-answer')).toContainText('样例营销服务');
  await fits(page);
  await page.screenshot({ path: info.outputPath('analysis.png'), fullPage: true });
  await page.locator('[data-act=ai-task]').click();
  await expect(page.locator('#panel [name=ownerId]')).toHaveValue('contact');
  expect((await site.api()).tasks).toHaveLength(0);
  await page.keyboard.press('Escape');
  await page.locator('#context').uncheck();
  await expect(page.locator('#ai-answer')).not.toBeVisible();
  await page.click('#generate');
  await expect(page.locator('#ai-answer')).toContainText('仅本次问题');
  await page.locator('.top [data-act=quick]').click();
  await page.fill('[name=note]', '样例顾问需要渠道验证');
  await page.click('button[name=ai]');
  await expect(page.locator('[name=need]')).toHaveValue('渠道验证');
  await page.keyboard.press('Escape');
  expect(calls).toEqual(['priority', 'query', 'standalone', 'note']);
  await go(page, 'settings');
  await page.locator('#view [data-act=lock]').click();
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  await expect(page.locator('body')).not.toContainText('营销试点');
});
