import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';
const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 24000,
  expect: { timeout: 4200 },
  use: {
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions: { executablePath: process.env.CHROME_PATH || (existsSync(mac) ? mac : undefined) },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 960 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
