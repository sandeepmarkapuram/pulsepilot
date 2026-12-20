import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 240_000,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['./tests/summary-reporter.ts'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: process.env.BASE_URL ?? 'https://pulsepilot-app.vercel.app',
    acceptDownloads: true,
    trace: 'retain-on-failure',
  },
});
