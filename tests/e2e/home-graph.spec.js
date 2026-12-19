import { test as base, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from '../../server/local.mjs';

const test = base.extend({
  site: async ({ page }, use) => {
    const home = mkdtempSync(join(tmpdir(), 'hub-home-graph-'));
    const key = randomBytes(32).toString('hex');
    writeFileSync(join(home, 'key'), key, { mode: 0o600 });
    const server = createServer({ home, dist: resolve('dist') });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    const post = async (path, data) => {
      const response = await page.request.post(url + '/api/' + path, {
        headers: { Authorization: 'Bearer ' + key },
        data,
      });
      expect(response.ok(), path + ' ' + response.status()).toBeTruthy();
      return response.json();
    };
    const login = async (changes) => {
      await post('workspace', { revision: 0, changes });
      await page.goto(url + '/#workspace');
      await page.locator('[data-act=key-login]').click();
      await page.fill('[name=key]', key);
      await page.locator('#edit button[type=submit]').click();
      await expect(page.locator('.heading')).toContainText('今日工作台');
      // On desktops the former submit button can overlap a node, pausing motion.
      if (await page.evaluate(() => matchMedia('(hover: hover)').matches)) await page.mouse.move(1, 1);
    };
    try {
      await use({ login, post });
      expect(errors).toEqual([]);
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
      rmSync(home, { recursive: true, force: true });
    }
  },
});

// Synthetic people and organizations with both dense and disconnected components.
function directory() {
  const names = [
    '林知远 周沐晴 顾承安 温子谦 谢婉汐 孟庭 陆书衡 宋嘉宁 陈启明 梁思妤',
    '林景言 叶文溪 胡维新 程锐 沈嘉宜 李语桐 许博远 瞿宁 王柏言 张启辰',
    '吴哲宇 郑舒雅 陶静文 白皓桐 徐泽川 黎凯 罗思恒 薛雨辰 苏晗 施嘉雯',
    '叶星宇 莫向晚 唐文谦 顾心怡 石佳皓 郭南川 周思源 李娅 廖安平 方越',
    '何宛言 刘卓然 孙一帆 章志远 郑宇航 杜思语 唐怡 焦颖 冯昀霖 汪北辰',
  ].join(' ').split(' ');
  const brands = [
    '澜序智造 青屿资本 星帆供应链 启川数科 云舟机器人 南棠物流 岚越光电 远序创投',
    '泊云科技 晴川智联 松禾智控 澄野设计 启帆半导体 汇湾云算 瞰海自动化 晨川储能',
    '森源智造 卓望数字 智屿咨询 云朗光电 望山医疗 星河智造 合川创投 方圆新材',
    '融栖投资 朗帆电子 晴屿传媒 清越数智 映川物流 亦桥数据 瀚越智控 辰栖科技',
    '镜湖商贸 南汐能源',
  ].join(' ').split(' ');
  const places = ['深圳', '香港', '杭州', '上海', '广州', '芜湖'];
  const roles = ['董事长', '合伙人', '采购总监', '技术负责人', '创始人', '市场总监'];
  const companies = brands.map((shortName, i) => ({
    id: 'c' + i, shortName, city: places[i % places.length],
    name: places[i % places.length] + shortName + (i % 3 ? '有限公司' : '股份有限公司'),
  }));
  const contacts = names.map((name, i) => ({
    id: 'p' + i, name, advisor: i % 5 === 0, member: i % 3 === 1, title: roles[i % roles.length],
  }));
  const changes = [
    ...contacts.map((record) => ({ table: 'contacts', record })),
    ...companies.map((record) => ({ table: 'companies', record })),
  ];
  const job = (i, j, title) => changes.push({
    table: 'affiliations',
    record: { id: 'a' + i + '-' + j, contactId: 'p' + i, companyId: 'c' + j,
      organization: companies[j].name, title, current: true },
  });
  for (let i = 0; i < 47; i++) job(i, i < 32 ? i : (i - 32) % 7, contacts[i].title);
  for (let i = 0; i < 30; i++) job(i, ((i % 5) + 1) % 5, '行业顾问');
  for (const [i, j] of [[0, 1], [0, 2], [0, 8], [1, 3], [8, 15], [6, 9], [4, 31]]) {
    changes.push({ table: 'relationships',
      record: { id: 'r' + i + '-' + j, fromId: 'p' + i, toId: 'p' + j, kind: '合作伙伴' } });
  }
  for (const [i, topic] of ['设备采购', '海外营销', '供应链', '云服务'].entries()) {
    changes.push(
      { table: 'needs', record: { id: 'n' + i, ownerId: 'c' + i, name: '寻找' + topic + '伙伴', tags: [topic] } },
      { table: 'resources', record: { id: 's' + i, ownerId: 'p' + (i + 10), name: topic + '服务', tags: [topic] } },
    );
  }
  return { changes, parties: new Map([...contacts, ...companies].map((r) => [r.id, r.name])) };
}

const firstGraph = (page) => page.locator('#view > .home-graph:first-child');
const nodes = (page) => firstGraph(page).locator('.orbit-node[data-node]');
const ids = (page) => nodes(page).evaluateAll((items) => items.map((el) => el.dataset.node).sort());

// Track rendered positions relative to the graph so scrolling is not mistaken for animation.
const displacement = (page) => nodes(page).evaluateAll(async (items) => {
  if (!items.length) throw Error('Expected visible graph nodes');
  const root = items[0].closest('.home-graph');
  function positions() {
    const box = root.getBoundingClientRect();
    return items.flatMap((item) => {
      const { x, y } = item.getBoundingClientRect();
      return [x - box.x, y - box.y];
    });
  }
  const initial = positions();
  const start = performance.now();
  let delta = 0;
  do {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    delta = Math.max(delta, ...positions().map((x, i) => Math.abs(x - initial[i])));
  } while (performance.now() - start < 350);
  return delta;
});

test('首页首屏展示动态关系图谱，支持暂停、换组、查看档案和完整图谱', async ({ page, site }, info) => {
  const { changes, parties } = directory();
  expect(parties.size).toBe(84);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await site.login(changes);
  const graph = firstGraph(page);
  await expect(graph).toBeInViewport();
  await expect(nodes(page).first()).toBeVisible();
  const initial = await ids(page);
  expect(initial.length).toBeGreaterThan(3);
  expect(initial.length).toBeLessThan(parties.size);
  expect(new Set(initial).size).toBe(initial.length);
  expect(initial.every((id) => parties.has(id))).toBe(true);
  await expect(graph.locator('.orbit-node circle.orbit-disc')).toHaveCount(initial.length);
  await expect(graph.locator('.orbit-line').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath('home.png') });
  await expect.poll(() => displacement(page)).toBeGreaterThan(0.05);
  const toggle = graph.locator('[data-orbit=pause]');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.blur();
  await page.mouse.move(1, 1);
  expect(await displacement(page)).toBeLessThan(0.01);

  const node = nodes(page).first();
  const name = parties.get(await node.getAttribute('data-node'));
  await node.click();
  await expect(page.locator('#panel h2')).toHaveText(name);
  await page.keyboard.press('Escape');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.blur();
  await page.mouse.move(1, 1);
  await expect.poll(() => displacement(page)).toBeGreaterThan(0.05);
  await graph.locator('[data-orbit=next]').click();
  await expect.poll(() => ids(page)).not.toEqual(initial);
  await expect(nodes(page).first()).toBeVisible();
  await graph.locator('[data-act=go][data-id=graph]').click();
  await expect(page.locator('.hg-node')).toHaveCount(84);
  await expect(nodes(page)).toHaveCount(0);

  const menu = page.locator('#side');
  if (!(await menu.isVisible())) await page.locator('[data-act=menu].mobile').click();
  await menu.locator('[data-id=home]').click();
  await expect(nodes(page).first()).toBeVisible();
  if (!(await menu.isVisible())) await page.locator('[data-act=menu].mobile').click();
  await menu.locator('[data-act=lock]').click();
  await expect(page.locator('[data-act=login]')).toBeVisible();
  await expect(page.locator('.orbit-node, .home-graph, .hg-node')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(name);
});

test('减少动画时静态展示少量真实记录，排除已归档档案', async ({ page, site }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await site.login([
    { table: 'contacts', record: { id: 'p', name: '温沐晴' } },
    { table: 'companies', record: { id: 'c', name: '深圳川霁制造有限公司', shortName: '川霁制造' } },
    { table: 'affiliations', record: { id: 'a', contactId: 'p', companyId: 'c', title: '董事', current: true } },
    { table: 'contacts', record: { id: 'hidden', name: '已归档伙伴', archived: true } },
  ]);
  await expect(nodes(page)).toHaveCount(2);
  expect(await ids(page)).toEqual(['c', 'p']);
  await expect(firstGraph(page)).not.toContainText('已归档伙伴');
  expect(await displacement(page)).toBeLessThan(0.01);
  await page.screenshot({ path: info.outputPath('small.png') });
  await firstGraph(page).locator('[data-node=c]').click();
  await expect(page.locator('#panel h2')).toHaveText('深圳川霁制造有限公司');
});

test('新账号首次登录的图谱提供导入引导，没有示例或原空间人脉', async ({ page, site }, info) => {
  await site.login([{ table: 'contacts', record: { id: 'owner-only', name: '林知远' } }]);
  await expect(nodes(page)).toHaveCount(1);
  const identifier = 'home@example.test';
  const { code } = await site.post('account', { action: 'invite', identifier });
  await page.reload();
  await page.locator('[data-act=activate]').click();
  await page.fill('#panel [name=identifier]', identifier);
  await page.fill('#panel [name=code]', code);
  await page.fill('#panel [name=password]', randomBytes(24).toString('hex'));
  await page.locator('#edit button[type=submit]').click();
  await expect(firstGraph(page)).toBeInViewport();
  await expect(nodes(page)).toHaveCount(0);
  await expect(firstGraph(page).locator('[data-act=restore]')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('林知远');
  await page.screenshot({ path: info.outputPath('empty.png') });
});
