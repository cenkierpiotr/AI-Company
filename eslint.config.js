import tseslint from 'typescript-eslint';

const subjectLiteral = '^(evt|cmd|intent)\\.';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/.next/**', '**/next-env.d.ts', '**/node_modules/**', '**/*.tsbuildinfo'] },
  ...tseslint.configs.recommended,
  {
    // Zakres regul: jawnie *.ts i *.tsx (ESLint przy argumentach katalogowych
    // pomija pliki, ktorych rozszerzenia nie sa zarejestrowane - *.tsx bez
    // tego wpisu nie przechodzilyby przez te reguly).
    files: ['**/*.{ts,tsx}'],
    rules: {
      // Parametry/zmienne z prefiksem "_" sa celowo nieuzywane (sygnatury portow).
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      // Jedna prawda o czasie: wylacznie Clock (packages/testing, instance-clock).
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message: 'Uzyj Clock zamiast Date.now().',
        },
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'Uzyj Clock zamiast new Date().',
        },
        {
          selector: `Literal[value=/${subjectLiteral}/]`,
          message: 'Tematy NATS tylko z packages/contracts/src/subjects.ts.',
        },
      ],
    },
  },
  {
    // Override dla testow (W21): katalogi test/tests pod apps/* i packages/*
    // sa jawnie w zakresie lintu (patrz files wyzej: {ts,tsx} w calym monorepo).
    // Wyjatki od no-restricted-syntax w testach sa celowe:
    // - testy weryfikuja same reguly i kontrakty (subjects, taint, pii-vault)
    //   i potrzebuja doscilnych literali tematow NATS oraz zadanego czasu,
    // - helpers/fake' w test/ symuluja zachowanie zegara i nie powinny
    //   zalezc od Clock produkcyjnego.
    // Pozostale reguly (no-explicit-any, no-unused-vars itd.) dzialaja
    // w testach bez zmian - w testach nie wlaczono zadnych dodatkowych regul.
    files: [
      'packages/contracts/src/subjects.ts',
      'packages/contracts/src/clock.ts',
      'packages/contracts/src/golden-rules-catalog.ts',
      // Testy jednostkowe/integracyjne pod apps/* i packages/* (w tym helpers).
      'apps/*/test/**/*.{ts,tsx}',
      'apps/*/tests/**/*.{ts,tsx}',
      'packages/*/test/**/*.{ts,tsx}',
      'packages/*/tests/**/*.{ts,tsx}',
      'packages/connectors/*/test/**/*.{ts,tsx}',
      'packages/connectors/*/tests/**/*.{ts,tsx}',
      // Testy e2e/adversarial w katalogu root.
      'tests/**/*.ts',
      'tests/**/*.tsx',
    ],
    rules: { 'no-restricted-syntax': 'off' },
  },
);
