# helpdesk-saas (K25)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: both (odczyt read w każdym trybie; zapis out: draft domyślny, execute za bramką)
Flaga: ACOS_HELPDESK_SAAS_ENABLED (włącza tylko `1`)
Tryby: read, draft (domyślny), execute (assertMode + decisionRef)
Procesy: support-ticket, itsm-change, sales-lead, crm-data-hygiene
Wersja API: zendesk=v2; freshdesk=v2; jira=3; teams=workflows (linki w sekcji Źródła)

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://developer.zendesk.com/api-reference/ticketing/tickets/tickets/ | 2026-12-12 | POST/GET/GET /api/v2/tickets, paginacja page/per_page, 429 z Retry-After, `external_id` NIE unikalny per konto |
| https://developers.freshdesk.com/api/ | 2026-12-12 | Basic auth, POST/GET /api/v2/tickets, paginacja page/per_page=100, `unique_external_id` = identyfikator kontaktu (requester), limity per plan |
| https://docs.atlassian.com/api/jira/REST/v3 | 2026-12-12 | POST /rest/api/3/issue, GET /rest/api/3/issue/{id}, comment, 429 z Retry-After |
| https://learn.microsoft.com/microsoftteams/platform/build-in-office-add-ins/using-teams-webhooks | 2026-12-12 | incoming webhook (Workflows), MessageCard, odpowiedz 200 "1", auth w URL |

## Endpointy i uwierzytelnianie
- Zendesk: `https://<domena>.zendesk.com/api/v2/...`, auth Basic (email + API token) lub Bearer (token). Auth wstrzykiwane przez `AuthSource` (nigdy z kodu).
- Freshdesk: `https://<domena>.freshdesk.com/api/v2/...`, auth Basic (API key jako login, hasło dowolne).
- Jira: `https://<domena>.atlassian.net/rest/api/3/...`, auth Bearer (scoped token) lub Basic (email + API token).
- Teams: incoming webhook o unikalnej sciezce (sekret w URL, z SecretStore), body MessageCard; auth = URL webhooka.

## Limity i kody błędów (mapowanie przez mapHttpError)
- 400/422 -> VALIDATION_FAILED; 401 -> UNAUTHENTICATED; 403 -> FORBIDDEN; 404 -> NOT_FOUND; 429 -> RATE_LIMITED; 5xx -> UNAVAILABLE.
- 429 z nagłówkiem `Retry-After` (sekundy) przechodzi w `retry_after_ms`; `withRetry` szanuje go i powtarza tylko dla operacji `idempotent` (GET).
- Freshdesk: limity per plan (np. Growth 100/min, Pro 400/min, Enterprise 700/min); sublimity per endpoint.
- Teams: okno ~30 min / ~30 wywolan i 60 wiadomosci/h; 429 z Retry-After.

## Idempotencja (klucz, test "dwa razy to samo = jeden skutek")
- Klucz = hex SHA-256 z `(provider|method|tresc)` (`createKey`); w trybie draft powtórzenie zwraca ten sam `DraftReceipt` (brak duplikatu szkicu), FakeConnector dedupuje po kluczu.
- W trybie execute POST (createTicket/addComment/notify) jest `idempotent: false` -> `withRetry` NIE powtarza po 429/5xx (fail closed): powtórzenie stworzyłoby drugi bilet/komentarz.
- Serwerowe dedup NIE istnieje po stronie dostawcy: `external_id` (Zendesk) NIE jest unikalne per konto; `unique_external_id` (Freshdesk) identyfikuje KONTAKT, nie bilet; Jira/Teams bez dedup. Dedup wywolan jest po stronie konektora/outbox (patrz ADR-0053).
- Test: "429 na create BEZ retry" i "draft: to samo dwa razy = jeden szkic".

## Nieufna treść (taint/untrusted, ścieżka guardrails)
- Wszystkie zwracane `Ticket`/`TicketComment` oraz `ChatNotificationDraft` (przychodzaca tresc) oznaczone `untrusted: true`; nie trafiaja do promptu agenta bez guardrails.
- Walidacja wstrzymuje zlosliwa tresc: zablokowane wzmianki masowe `!channel/@everyone` w powiadomieniach, limity dlugosci (1-5000 bilet, 1-4000 powiadomienie), walidacja adresu i pol.

## Mapowanie na port ACOS
- `HelpdeskPort { listTickets; getTicket; createTicket; addComment; notify }`; `HelpdeskConnector` (direction out, direction manifest both) + `FakeHelpdeskConnector`.
- Backends wstrzykiwane: `ZendeskBackend`, `FreshdeskBackend`, `JiraBackend` (ITSM/zmiany), `TeamsBackend` (powiadomienia). `AuthSource` i `HttpDeps` (transport, auth, correlationId, sleep) z SDK `FetchHttpTransport`/`RecordingTransport`/`ReplayTransport`.
- Zapis tylko w trybie execute za `ModeGates.executeAllowed` (assertMode, fail closed); odczyt w każdym trybie.

## Fixture'y (źródło, URL, data)
- `test/fixtures/responses.json`: przyklady z dokumentacji Zendesk/Freshdesk/Jira/Teams (2026-12-12). Znacznik `_source` w pliku. Brak realnych wywolan.

## Uwagi dla Z1
- Pakiet `packages/connectors/helpdesk-saas` wymaga `@acos/connector-sdk`, `@acos/contracts`, `zod` (workspace); symlinks w `node_modules/` utworzone lokalnie, instalacja przez Z1.
- Do `compose.ts`/`module-flags.ts` dodać `ACOS_HELPDESK_SAAS_ENABLED=1` (włącza tylko `1`), tryb domyslny `draft`.
- `AuthSource.authorization()` zwraca gotowy nagłówek (Basic/Bearer) z `SecretStore` - sekrety nigdy w kodzie, logach ani nagraniach (`RecordingTransport` czyści `authorization`).

## Wynik
- S1-S6 zrealizowane; 25 testow kontraktowych PASS; `tsc -p tsconfig.build.json` bez bledow.
- Status: zbudowany wg dokumentacji, niezweryfikowany na żywo (brak kont testowych).
- BLOKER: brak.
