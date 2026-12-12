// Synthetic fixture only. No images or model requests leave this browser test.
import { expect } from '@playwright/test';
export async function scanCards(page) {
  const scanner = page.locator('#businessCardDialog');
  let calls = 0;
  await page.route('**/api/scan-business-card', async (route) => {
    calls++;
    expect(route.request().postDataJSON().image).toMatch(/^data:image\/jpeg;base64,/);
    expect(route.request().headers().authorization).toBeTruthy();
    await route.fulfill({
      json: {
        card: {
          contactName: 'Person ' + calls,
          companyName: 'Sample Group',
          phone: '000' + calls,
          cardNotes: '<script>unsafe</script>',
        },
      },
    });
  });
  for (let i = 1; i <= 2; i++) {
    await page.getByRole('button', { name: '名片扫描', exact: true }).click();
    await page.locator('#businessCardFile').setInputFiles({
      name: 'sample.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
        'base64',
      ),
    });
    expect(calls).toBe(i - 1);
    await scanner.getByText('识别名片', { exact: true }).click();
    await expect(scanner.locator('[name=contactName]')).toHaveValue('Person ' + i);
    if (i === 2) await scanner.locator('[name=confirmUpdate]').check();
    await page.locator('#saveBusinessCardButton').click();
    await expect(scanner).not.toBeVisible();
  }
}
