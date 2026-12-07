import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/ui',
  outputDir: 'test-results/output',
  timeout: 20_000,
  use: {
    baseURL: 'http://localhost:5173/',
    browserName: 'chromium',
    viewport: { width: 412, height: 915 }, // a typical Android phone
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    timezoneId: 'Europe/Berlin',
    locale: 'en-GB',
  },
  webServer: { command: 'npx vite --port 5173 --strictPort', url: 'http://localhost:5173/', reuseExistingServer: true },
})
