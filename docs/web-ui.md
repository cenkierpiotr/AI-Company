# UI (apps/web) - przewodnik dla zadań T08, T10, T11, T13, T14, T15

Decyzja architektoniczna: `docs/adr/0008-ui-in-core.md`. Next.js działa w procesie `core` (Fastify).
Bez `WEB_DIR` core obsługuje tylko API. Z `WEB_DIR` wszystko poza `/api` i `/healthz` trafia do Next.

## Dodanie strony
1. Utwórz `apps/web/app/<trasa>/page.tsx` (Server Component, UI po polsku).
2. Na początku wywołaj `const session = await requireSession('approver');` (`src/lib/session.ts`).
   Brak sesji przekierowuje na `/login`, zbyt niska rola na `/`.
3. Dodaj wpis do `NAV_ITEMS` w `src/nav.ts` (`href`, `label`, `minRole`). Menu filtruje `visibleNav(role)`.
4. Importy w `apps/web` bez rozszerzenia `.js` (bundler Next nie mapuje `.js` na `.ts`).

## Wywołania API z przeglądarki
`src/api/client.ts`: `apiFetch<T>(path, { method, body })` (same-origin, cookie, `X-CSRF-Token` dla metod
zmieniających stan, pobierany z `/api/v1/auth/me`). Błędy: `ApiRequestError` z `parseApiError`
(`code`, `message`, `hint` z `fix_hint`, `status`). Pokazuj `hint` użytkownikowi.

## Uwierzytelnianie (core)
- `POST /api/v1/auth/login` `{login, password}`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout`.
- Sesja: nieprzezroczysty token w cookie `__Host-acos_session` (HttpOnly, Secure, SameSite=Strict);
  w bazie tylko sha256. Bezczynność 1 h, bezwzględnie 8 h. Throttling: 5 błędów na 15 min na login.
- Trasy API: `createAuthenticator` (Bearer dla agentów, cookie dla UI; cookie + metoda zmieniająca
  stan wymaga `X-CSRF-Token`). Role: `requireRole(authenticate, 'approver')` z `auth/rbac.ts`
  (`viewer < approver < admin`). Tożsamość człowieka: `{kind:'human', personId, role, accountId, login}`.

## Nagłówki i CSP
`web/security-headers.ts`: CSP z nonce per żądanie (bez `unsafe-inline`, bez CDN), `frame-ancestors 'none'`,
nosniff, COOP, Referrer-Policy, Permissions-Policy, HSTS przy Secure. Root layout czyta `headers()`,
więc strony są renderowane per żądanie i Next dokleja nonce. Nie dodawaj `style=` ani skryptów inline.

## Dostępność
WCAG 2.1 AA: skip link, `lang="pl"`, `nav aria-label="Główna"`, etykiety powiązane z polami, focus-visible,
kontrast w `app/globals.css`. Nowe ekrany sprawdzaj axe (`e2e/login.spec.ts` jako wzór).

## Testy
- Jednostkowe: `apps/web/test/*.test.ts` (`pnpm test:unit`, bez DOM, `createElement` + render do HTML).
- E2E: `E2E_PASSWORD=<haslo> E2E_CHROMIUM=/usr/bin/chromium pnpm --filter @acos/web e2e`
  (harness `e2e/server.ts`: core + Next, magazyny w pamięci, konta `admin` i `viewer`, bez Postgresa).
- Konta tworzy się w tabeli `user_accounts` (kolumna `password_hash`, migracja `0100_web_auth.sql`),
  hash przez `hashPassword` z `apps/core/src/auth/password.ts`.

## Zmienne środowiskowe
`WEB_DIR` (katalog zbudowanego web, w obrazie `/app/web`), `ACOS_INSECURE_COOKIES=1` (tylko lokalny HTTP),
`CORE_INTERNAL_URL` (adres core widziany z Next, domyślnie `http://127.0.0.1:$PORT`).
