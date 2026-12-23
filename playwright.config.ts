import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4173/tools/axis/';

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.pw.ts',
  use: { baseURL },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --base /tools/axis/',
    url: baseURL,
  },
});
