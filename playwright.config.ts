import { defineConfig, devices } from '@playwright/test';
import { requireSystemTestDatabaseUrl } from './e2e/test-database';

const databaseUrl = requireSystemTestDatabaseUrl(process.env.DATABASE_URL);
const apiPort = process.env.E2E_API_PORT ?? '4000';
const webPort = process.env.E2E_WEB_PORT ?? '3000';
const apiOrigin = `http://127.0.0.1:${apiPort}`;
const webOrigin = `http://localhost:${webPort}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: webOrigin,
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'node src/api/dist/src/main.js',
      url: `${apiOrigin}/api/events`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: apiPort,
        DATABASE_URL: databaseUrl,
        DIRECT_URL: databaseUrl,
        WEB_ORIGIN: webOrigin,
        SESSION_SECRET: 'unievent-pa5-e2e-session-secret-key-2026',
        TICKET_QR_SECRET: 'unievent-pa5-e2e-qr-hmac-secret-2026',
        DEV_LOGIN_ENABLED: 'true',
        PAYMENT_PROVIDER_MODE: 'mock',
        DEMO_ENABLED: 'false',
      },
    },
    {
      command: `npx --workspace @unievent/web next dev --port ${webPort}`,
      url: `${webOrigin}/dev-login`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        API_ORIGIN: apiOrigin,
      },
    },
  ],
});
