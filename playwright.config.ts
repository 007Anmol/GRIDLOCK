import { defineConfig } from '@playwright/test';

const web = 'http://127.0.0.1:4300';
const api = 'http://127.0.0.1:4400';

export default defineConfig({
  testDir: './tests/e2e',
  use: { baseURL: web, channel: process.env.GRIDLOCK_BROWSER_CHANNEL },
  webServer: [
    { command: 'npm run dev:api', url: api + '/health', env: { PORT: '4400', WEB_ORIGIN: web, GRIDLOCK_MODE: 'local' } },
    { command: 'npm run dev:web', url: web, env: { PORT: '4300', NEXT_PUBLIC_API_BASE_URL: api + '/api/v1' } },
  ],
});
