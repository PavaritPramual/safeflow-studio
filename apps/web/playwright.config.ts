import { defineConfig } from '@playwright/test'

const simulator = process.env.STUDIO_API_TARGET ?? 'http://127.0.0.1:3000'

export default defineConfig({
  testDir: './tests',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:5181' },
  webServer: [
    ...(process.env.STUDIO_API_TARGET ? [] : [{
      command: 'pnpm -w start',
      url: simulator + '/api/v1/home/state',
      reuseExistingServer: !process.env.CI,
    }]),
    {
      command: 'pnpm build && pnpm exec vite preview --host 127.0.0.1 --port 5181 --strictPort',
      url: 'http://127.0.0.1:5181',
      reuseExistingServer: false,
    },
  ],
})
