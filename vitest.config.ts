import { defineConfig } from 'vitest/config';

// Vitest 5: konfiguracja projektow w `projects` (zastepuje vitest.workspace.ts).
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['{packages,apps}/*/test/**/*.test.{ts,tsx}', '{packages,apps}/*/src/**/*.test.ts', 'packages/connectors/*/test/**/*.test.ts', 'tests/adversarial/**/*.test.ts', 'tests/ops/**/*.test.ts'],
          exclude: ['**/*.int.test.ts', '**/node_modules/**', '**/dist/**'],
        },
      },
      {
        test: {
          name: 'e2e',
          include: ['tests/e2e/**/*.test.ts'],
          exclude: ['**/*.int.test.ts', '**/node_modules/**', '**/dist/**'],
          testTimeout: 30000,
        },
      },
      {
        test: {
          name: 'int',
          include: ['{packages,apps}/*/test/**/*.int.test.ts', '{packages,apps}/*/src/**/*.int.test.ts', 'packages/connectors/*/test/**/*.int.test.ts'],
          exclude: ['**/node_modules/**', '**/dist/**'],
          // beforeAll tworzy baze i stosuje ~90 migracji (createTestDb); domyslne 10 s hooka to za malo przy load serwera testowego 20-30 (flaky handover.int, fala 45).
          testTimeout: 60000,
          hookTimeout: 180000,
          setupFiles: ['apps/core/test/setup/pg-date-parser.ts'],
        },
      },
    ],
  },
});
