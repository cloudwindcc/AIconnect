import { test, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from '../../server/local.mjs';

async function go(page, id) {
  const menu = page.locator('#side');
  if (!(await menu.isVisible())) await page.locator('[data-act=menu].mobile').click();
  await menu.locator(`[data-act=go][data-id="${id}"]`).click();
}

async function submit(page) {
  await page.locator('#edit button[type=submit]').click();
  await expect(page.locator('#panel')).toBeHidden();
}

const tab = (page, id) => page.locator(`.circle-tabs [data-act=circle-tab][data-id="${id}"]`).click();
const fits = async (page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();

test('跨空间授权仅开放选定的二级人脉，匹配和引荐后可撤销', async ({ page, context }, info) => {
  test.setTimeout(50000);
  const home = mkdtempSync(join(tmpdir(), 'hub-circles-'));
  const ownerKey = randomBytes(32).toString('hex');
  writeFileSync(join(home, 'key'), ownerKey, { mode: 0o600 });
  const server = createServer({ home, dist: resolve('dist') });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const api = async (path, token, data) => {
    const res = await page.request.fetch(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      data,
    });
    expect(res.ok(), path + ' ' + res.status()).toBeTruthy();
    return res.json();
  };
  const errors = [];
  try {
    // Different identities in two tabs, using only temporary local credentials.
    const org = await context.newPage();
    for (const browserTab of [page, org]) {
      browserTab.on('pageerror', (err) => errors.push(err.message));
      await browserTab.goto(origin + '/#workspace');
    }
    const identifier = 'org@example.test';
    const password = randomBytes(24).toString('hex');
    const { code } = await api('account', ownerKey, { action: 'invite', identifier });
    const { token } = await api('account', null, { action: 'activate', identifier, password, code });
    const ownerSnapshot = await api('workspace', ownerKey, {
      revision: 0,
      changes: [
        { table: 'companies', record: { id: 'anchor', name: '示例商会' } },
        { table: 'contacts', record: { id: 'local', name: '本地采购经理' } },
        { table: 'needs', record: { id: 'n1', ownerId: 'local', name: '寻找供应链培训', tags: ['供应链'] } },
      ],
    });
    const orgSnapshot = await api('workspace', token, {
      revision: 0,
      changes: [
        {
          table: 'contacts',
          record: {
            id: 'org-private-key',
            name: '示例培训师',
            member: true,
            memberNo: 'MEMBER-00888',
            phone: '13012345678',
            email: 'hidden@example.test',
            notes: '本机构内部笔记',
          },
        },
        { table: 'contacts', record: { id: 'hidden', name: '未授权会员' } },
        { table: 'contacts', record: { id: 'paused', name: '已暂停会员', noContact: true } },
        {
          table: 'resources',
          record: { id: 'r1', ownerId: 'org-private-key', name: '供应链培训服务', tags: ['供应链'] },
        },
      ],
    });

    await org.fill('#panel [name=identifier]', identifier);
    await org.fill('#panel [name=password]', password);
    await submit(org);
    await go(org, 'circles');
    await org.locator('[data-act=circle-profile]').click();
    await org.fill('#panel [name=name]', '示例商会');
    await submit(org);
    const peer = await org.inputValue('#circle-code');
    expect(peer).toMatch(/^[a-f0-9]{24}$/i);

    await page.locator('[data-act=key-login]').click();
    await page.fill('#panel [name=key]', ownerKey);
    await submit(page);
    await go(page, 'companies');
    await page.locator('#records [data-id=anchor]').click();
    await page.locator('#panel [data-act=circle-apply]').click();
    await expect(page.locator('#panel [name=anchorId]')).toHaveValue('anchor');
    await page.fill('#panel [name=name]', '示例顾问');
    await page.fill('#panel [name=code]', peer);
    await page.fill('#panel [name=purpose]', '对接供应链培训团队');
    await submit(page);
    const pending = await api('circles', ownerKey);
    expect(pending.cards).toEqual([]);
    expect(pending.outgoing).toMatchObject([{ status: 'pending', anchorId: 'anchor' }]);

    await org.locator('[data-act=circle-refresh]').click();
    await tab(org, 'manage');
    await expect(org.locator('#view')).toContainText('对接供应链培训团队');
    await org.locator('[data-act=circle-preview]').click();
    const choices = org.locator('#panel [name=ids]');
    await expect(choices).toHaveCount(2);
    await expect(org.locator('#panel')).not.toContainText('已暂停会员');
    await expect(org.locator('#panel [name=ids]:checked')).toHaveCount(0);
    await expect(org.locator('#edit button[type=submit]')).toBeDisabled();
    await org.locator('#panel [name=ids][value=org-private-key]').check();
    await expect(org.locator('#panel [name=ids]:checked')).toHaveCount(1);
    await org.selectOption('#panel [name=days]', '90');
    await fits(org);
    await org.screenshot({ path: info.outputPath('approval.png') });
    await submit(org);

    const authorised = await api('circles', ownerKey);
    expect(authorised.cards).toMatchObject([{ name: '示例培训师' }]);
    expect(Math.abs(authorised.outgoing[0].expiresAt - Date.now() / 1000 - 90 * 86400)).toBeLessThan(60);
    expect(JSON.stringify(authorised)).not.toMatch(
      /org-private-key|MEMBER-00888|13012345678|hidden@example.test|本机构内部笔记|未授权会员|已暂停会员/,
    );
    await go(page, 'circles');
    await expect(page.locator('#circle-search')).toBeVisible();
    await expect(page.locator('.circle-card')).toContainText('示例培训师');
    await page.fill('#circle-search', '未授权会员');
    await expect(page.locator('.circle-card:visible')).toHaveCount(0);
    await page.fill('#circle-search', '培训');
    await expect(page.locator('.circle-card:visible')).toHaveCount(1);
    await page.locator('#circle-search').blur();
    await expect(page.locator('#toast')).toBeHidden({ timeout: 6000 });
    await fits(page);
    await page.screenshot({ path: info.outputPath('directory.png'), fullPage: true });
    await tab(page, 'matches');
    await expect(page.locator('#view')).toContainText('寻找供应链培训');
    await expect(page.locator('#view')).toContainText('供应链培训服务');
    await fits(page);
    await page.screenshot({ path: info.outputPath('matches.png'), fullPage: true });
    await page.locator('[data-act=circle-introduce]').click();
    await page.fill('#panel [name=reason]', '请安排一次线上介绍');
    await submit(page);

    await org.locator('[data-act=circle-refresh]').click();
    await tab(org, 'introductions');
    await expect(org.locator('#view')).toContainText('请安排一次线上介绍');
    await org.locator('[data-act=circle-reply][data-table=accept]').click();
    await org.fill('#panel [name=reply]', '会先向培训师确认意愿');
    await submit(org);
    await page.locator('[data-act=circle-refresh]').click();
    await tab(page, 'introductions');
    await expect(page.locator('#view')).toContainText('会先向培训师确认意愿');

    await tab(org, 'manage');
    await org.locator('[data-act=circle-preview]').click();
    await expect(org.locator('[name=ids]:checked')).toHaveCount(1);
    await org.locator('[name=ids][value=org-private-key]').uncheck();
    await org.locator('[name=ids][value=hidden]').check();
    await submit(org);
    const edited = await api('circles', ownerKey);
    expect(edited.cards.map((c) => c.name)).toEqual(['未授权会员']);
    expect(edited.introductions).toHaveLength(0);
    expect(edited.outgoing[0].expiresAt).toEqual(authorised.outgoing[0].expiresAt);
    await org.locator('[data-act=circle-revoke]').click();
    await submit(org);
    await page.locator('[data-act=circle-refresh]').click();
    await tab(page, 'matches');
    await expect(page.locator('.circle-body .blank')).toBeVisible();
    await expect(page.locator('#view')).not.toContainText('示例培训师');
    await expect(page.locator('[data-act=circle-introduce]')).toHaveCount(0);
    const revoked = await api('circles', ownerKey);
    expect(revoked.cards).toEqual([]);
    expect(revoked.introductions).toEqual([]);
    expect(revoked.outgoing[0].status).toBe('revoked');
    expect(await api('workspace', ownerKey)).toEqual(ownerSnapshot);
    expect(await api('workspace', token)).toEqual(orgSnapshot);
    expect(errors).toEqual([]);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    rmSync(home, { recursive: true, force: true });
  }
});
