# ADR-0001: Monorepo pnpm + TypeScript

- Status: przyjety
- Data: 2026-11-30

## Kontekst

AI Company OS sklada sie z kilku pakietow wspoldzielacych kontrakty (schematy zdarzen, bledy, intencje), warstwe danych, kryptografie i dwie aplikacje (core, agent-worker). Potrzebna jest jedna prawda o typach i wersjach, szybkie testy jednostkowe oraz reprodukowalny build na lokalnym runnerze CI (serwer testowy).

## Decyzja

- Monorepo z pnpm workspaces (`packages/*`, `apps/*`), pnpm przypiety w `packageManager`.
- TypeScript w trybie strict (`noUncheckedIndexedAccess`, `module: NodeNext`, `target: ES2023`), kazdy pakiet z `composite: true`.
- Node LTS z `.nvmrc` (24).
- Vitest z projektami `unit` i `int` (konfiguracja w `vitest.config.ts`, `projects`), Zod dla kontraktow, ESLint (typescript-eslint) z regulami: brak `Date.now()`/`new Date()` w kodzie domenowym oraz tematy NATS tylko z `subjects.ts`.
- Nazwy pakietow w przestrzeni `@acos/*`.
- Pre-commit (`.githooks`): gitleaks na stagingu i blokada em-dash w plikach Markdown.

## Konsekwencje

- Jeden lockfile, wspolne skrypty root (`build`, `typecheck`, `test:unit`, `test:int`).
- Zmiana narzedzi (ORM, NATS) wymaga osobnych ADR (M0-T02 i kolejne).
- Gitleaks wymaga binarki na hoscie; bez niej hook ostrzega i pomija skan, ale em-dash nadal blokuje.
- Vitest 5 nie uzywa `vitest.workspace.ts`; projekty zdefiniowano w `vitest.config.ts`.
