import { defineConfig } from '@playwright/test';

// Serwer testowy (core + Next, magazyny w pamięci): pnpm --filter @acos/web e2e:server
// Hasło kont testowych z E2E_PASSWORD (nigdy w repo). Uruchom: E2E_PASSWORD=... pnpm --filter @acos/web e2e
const port = Number(process.env['E2E_PORT'] ?? 3100);

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: 'pl-PL',
    // E2E_CHROMIUM: ścieżka do systemowej przeglądarki, gdy nie pobrano przeglądarek Playwrighta.
    launchOptions: process.env['E2E_CHROMIUM'] ? { executablePath: process.env['E2E_CHROMIUM'] } : {},
  },
  webServer: {
    command: 'pnpm run e2e:server',
    url: `http://127.0.0.1:${port}/healthz`,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
