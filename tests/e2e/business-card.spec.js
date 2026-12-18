import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Exercise the real dialog and scanner in isolation, without a server or live credentials.
test.beforeEach(async ({ page }) => {
  const html = readFileSync('index.html', 'utf8');
  const dialog = html.match(/<dialog id="businessCardDialog"[\s\S]*?<\/dialog>/)[0];
  await page.setContent(dialog);
  await page.evaluate(async (source) => {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const { createBusinessCardScanner } = await import(url);
    URL.revokeObjectURL(url);
    window.unauthorized = 0;
    window.fetch = () =>
      new Promise((resolve) => {
        window.finishScan = resolve;
      });
    window.scanner = createBusinessCardScanner({
      canEdit: () => true,
      authHeaders: () => ({ Authorization: 'Bearer test' }),
      findDuplicate: (draft) => (draft.companyName === 'A' ? { id: 'a', name: 'Company A' } : null),
      onSave: () =>
        new Promise((resolve, reject) => {
          window.finishSave = { resolve, reject };
        }),
      onUnauthorized: () => window.unauthorized++,
    });
    window.scanner.open();
  }, readFileSync('src/business-card.js', 'utf8'));
});

async function startScan(page) {
  await page.locator('#businessCardFile').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await page.locator('#recognizeBusinessCardButton').click();
}

test('名片扫描收到当前会话的 401 时清空草稿并通知应用', async ({ page }) => {
  await startScan(page);
  await page.evaluate(() => window.finishScan(new Response('Expired', { status: 401 })));
  await expect(page.locator('#businessCardDialog')).not.toBeVisible();
  await expect(page.locator('#businessCardPreview')).not.toHaveAttribute('src');
  expect(await page.evaluate(() => window.unauthorized)).toBe(1);
});

for (const status of [200, 401]) {
  test(`旧会话名片识别返回 ${status} 不影响新账号`, async ({ page }) => {
    await startScan(page);
    await page.evaluate((status) => {
      window.scanner.close();
      window.scanner.open();
      window.finishScan(Response.json({ card: { contactName: 'Person A' } }, { status }));
    }, status);
    await expect(page.locator('#businessCardDialog')).toBeVisible();
    await expect(page.locator('[name=contactName]')).toHaveValue('');
    expect(await page.evaluate(() => window.unauthorized)).toBe(0);
  });
}

for (const result of ['resolve', 'reject']) {
  test(`保存名片过程中切换账号，忽略旧会话保存结果 ${result}`, async ({ page }) => {
    await page.locator('[name=companyName]').fill('A');
    await page.locator('[name=confirmUpdate]').check();
    await page.locator('#saveBusinessCardButton').click();
    await page.evaluate(() => window.scanner.close());
    await expect(page.locator('#businessCardDialog')).not.toBeVisible();
    await expect(page.locator('#businessCardDuplicateText')).toHaveText('');
    await expect(page.locator('[name=companyName]')).toHaveValue('');
    await page.evaluate(() => window.scanner.open());
    await page.locator('[name=companyName]').fill('B');
    await page.evaluate((result) => window.finishSave[result](new Error('A failed')), result);
    await expect(page.locator('#businessCardDialog')).toBeVisible();
    await expect(page.locator('[name=companyName]')).toHaveValue('B');
    await expect(page.locator('#businessCardStatus')).not.toContainText('A failed');
  });
}
