# ADR-0008: UI jako moduł w kontenerze core

## Status
Zaakceptowany

## Kontekst
Projekt AI Company OS działa w oparciu o cztery kontenery Docker Compose: `core`, `agent-worker`, `postgres` oraz `nats`, co weryfikuje test `compose-smoke`. System wymaga interfejsu użytkownika w języku polskim, spełniającego WCAG 2.1 AA, z silnym uwierzytelnianiem sesyjnym i punktem rozszerzeń dla kolejnych modułów. Piąty kontener zwiększyłby zużycie RAM, wymagałby reverse proxy i rozproszyłby obsługę bezpieczeństwa.

## Decyzja
Interfejs oparty na Next.js 16 (App Router, React 19) działa jako custom server w tym samym procesie Node.js co Fastify w kontenerze `core`.

1. **Routing**: Fastify obsługuje `/api` i `/healthz`, a przez `setNotFoundHandler` przekazuje pozostałe żądania do handlera Next. `compose-smoke` nadal widzi 4 kontenery.
2. **Sesje i hasła**:
   - Sesje w Postgresie (`user_sessions`). Klient dostaje nieprzejrzysty token 32 B, w bazie jest wyłącznie jego `sha256`. Limity: bezczynność 60 min, bezwzględnie 8 h.
   - Hasła `argon2id` (`node:crypto`, `m=19456`, `t=2`, `p=1`). Throttling: 5 błędów na 15 min.
   - Kolumna `oidc_subject` rezerwuje miejsce na opcjonalny adapter OIDC.
   - Bearer HS256 dla agentów i integracji pozostaje bez zmian.
3. **Cookie i CSRF**: `__Host-acos_session` z `HttpOnly`, `Secure`, `SameSite=Strict`. Żądania zmieniające stan, uwierzytelnione cookie, wymagają nagłówka `X-CSRF-Token`.
4. **Role**: z `user_accounts.role`, hierarchia `viewer < approver < admin`. Guard w `core` przed Next odsyła 302 na `/login`; strony dodatkowo wołają `requireSession(minRole)`.
5. **CSP i nagłówki**: `default-src 'self'`, `script-src` z `nonce` generowanym per żądanie przez `core`, bez `unsafe-inline` i bez zewnętrznego CDN, `frame-ancestors 'none'`. Do tego `nosniff`, `Referrer-Policy: no-referrer`, COOP, Permissions-Policy, HSTS.
6. **Nawigacja i dostępność**: rejestr `NAV_ITEMS` (z `minRole`) w `apps/web/src/nav.ts` to punkt rozszerzeń dla zadań T08, T10, T11, T13, T14, T15. UI po polsku, zgodność WCAG 2.1 AA sprawdzana przez axe w Playwright.

## Konsekwencje
- Jeden proces do uwierzytelnienia, jedna powierzchnia ataku, brak proxy i drugiego portu, mniejsze zużycie RAM.
- Awaria UI może wpływać na proces `core`, dlatego błędy handlera Next są przechwytywane i zwracają 500 bez zrzucania procesu.
- Obraz `core` jest większy: `Dockerfile` buduje web i kopiuje artefakty do `/app/web`.

## Alternatywy odrzucone
- **Osobny kontener web z reverse proxy**: piąty kontener, więcej RAM, dodatkowy port, trudniejsze współdzielenie autoryzacji.
- **SPA statyczna z CDN**: brak nonce per żądanie, zależność od zewnętrznej sieci, brak ochrony tras po stronie serwera.
- **JWT w localStorage**: podatność na kradzież przez XSS, brak natychmiastowego unieważniania sesji.
