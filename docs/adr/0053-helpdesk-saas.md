# ADR-0053: Konektor helpdesk/ITSM (Zendesk, Freshdesk, Jira, Teams)

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: Z0 (FetchHttpTransport, withRetry, mapHttpError, ConnectorManifest), K24 (wzorzec SaaS), K22 (kalendarz)

## Kontekst

Procesy `support-ticket`, `itsm-change`, `sales-lead`, `crm-data-hygiene` potrzebują wejść (odczyt ticketa) i wyjść (tworzenie biletu, komentarz, powiadomienie). Cztery powszechne dostawcy: Zendesk (tickety, token), Freshdesk (API v2), Jira (REST v3, ITSM/zmiany) i Teams (incoming webhook/Workflows). Brak kont testowych: implementacja wyłącznie na dokumentacji.

## Decyzja

1. Jeden port `HelpdeskPort { listTickets; getTicket; createTicket; addComment; notify }` i jeden `HelpdeskConnector` (direction `out` w klasie, `both` w manifeście), z backendem wstrzykiwanym (`ZendeskBackend`/`FreshdeskBackend`/`JiraBackend`/`TeamsBackend`). Tryb domyślny `draft`; `execute` tylko przez `assertMode` i `ModeGates.executeAllowed` (fail closed).
2. W trybie `draft` zapisy są budowane i zapisywane jako szkic (`DraftReceipt`), NIC nie wychodzi na zewnątrz; powtórzenie zwraca ten sam `DraftReceipt` (klucz SHA-256). `FakeHelpdeskConnector` dedupuje w pamięci po kluczu.
3. Autoryzacja przez `AuthSource.authorization()` z `SecretStore` (gotowy nagłówek Basic/Bearer), nigdy z kodu; `RecordingTransport` czyści `authorization` w nagraniach.
4. POST (createTicket/addComment/notify) jest `idempotent: false` -> `withRetry` nie powtarza po 429/5xx (fail closed), bo dostawcy nie mają serwerowego dedup ticketa: `external_id` (Zendesk) nie jest unikalne per konto, `unique_external_id` (Freshdesk) identyfikuje kontakt, Jira/Teams bez dedup. Dedup wywołań jest po stronie konektora/outbox.
5. Treść zwracana (Ticket, comment) i przychodząca (powiadomienie) oznaczona `untrusted: true`; zablokowane wzmianki masowe i limity długości.
6. Jira obsługuje model ITSM/zmian: `project.key`, `issueType`, opis jako `description`; get/comment przez `/rest/api/3/issue/{id}`.
7. Teams realizuje `notify` (MessageCard) na incoming webhook; odczyt ticketa zwraca pusty (to kanał powiadomienia).

## Alternatywy

- SDK poszczególnych dostawców zamiast wspólnego `HttpTransport`: odrzucone, bo `withRetry`/`mapHttpError`/`RecordingTransport` i `assertMode` z SDK dają spójną obsługę 429/5xx i czyszczenie sekretów.
- Retry POST z kluczem idempotencji: odrzucone, bo dostawcy nie respektują klucza idempotencji biletu (ryzyko duplikatu).
- Idempotencja po `external_id`/`unique_external_id`: odrzucone, bo te pola nie gwarantują dedup ticketa (patrz punkt 4).

## Ryzyka

- Brak testu na żywo; kształt API wzięty z dokumentacji (data odczytu 2026-12-12).
- Zendesk/Freshdesk nie gwarantują dedup ticketa: powtórzenie create tworzy drugi bilet; ochrona jest po stronie konektora (outbox/draft), nie dostawcy.
- Paginacja Freshdesk cap 300 stron (30 000 rekordów); `maxPages` (domyślnie 50) ogranicza pobieranie.
- `AuthSource` zwraca gotowy nagłówek; przy błędnej konfiguracji SecretStore auth może być pusty (401 mappowane przez `mapHttpError`).
