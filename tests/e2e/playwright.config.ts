import { defineConfig } from '@playwright/test';

// Konfiguracja Playwright dla scenariuszy P2P w tests/e2e (wzór: apps/web/playwright.config.ts).
// Ten sam serwer testowy co e2e web (core + Next, magazyny w pamięci): pnpm --filter @acos/web e2e:server.
// Hasło kont testowych z E2E_PASSWORD (nigdy w repo). Uruchomienie:
//   E2E_PASSWORD=... pnpm exec playwright test -c tests/e2e/playwright.config.ts
// Port z E2E_PORT (domyślnie 3100), systemowa przeglądarka z E2E_CHROMIUM.
const port = Number(process.env['E2E_PORT'] ?? 3100);

export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.ts',
  // Scenariusze zmieniają wspólny magazyn w pamięci: seria, bez równoległości w obrębie pliku.
  fullyParallel: false,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: 'pl-PL',
    launchOptions: process.env['E2E_CHROMIUM'] ? { executablePath: process.env['E2E_CHROMIUM'] } : {},
  },
  webServer: {
    command: 'pnpm --filter @acos/web e2e:server',
    url: `http://127.0.0.1:${port}/healthz`,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
