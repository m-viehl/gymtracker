import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: './', // the Android WebView loads the bundle from local files
  test: { include: ['tests/*.test.ts'], env: { TZ: 'Europe/Berlin' } },
})
