# ADR-0050: Konektor kalendarza (CalDAV, Google Calendar, Microsoft Graph)

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: Z0 (FetchHttpTransport, OAuth2Client, withRetry, ConnectorManifest)

## Kontekst

Proces `investor-relations` (krok `calendar`) i inne procesy firmy (umawianie spotkań, harmonogramy) potrzebują wejść i wyjść do kalendarza. Trzy powszechne dostawcy: Google Calendar (REST v3), Microsoft Graph (v1.0) i CalDAV (RFC 4791). Brak kont testowych: implementacja wyłącznie na dokumentacji.

## Decyzja

1. Jeden port `CalendarPort { listEvents(range); createEvent(draft); respond(id, answer) }` i jeden `CalendarConnector`, z backendem wstrzykiwanym (`GoogleCalendarBackend`/`GraphCalendarBackend`/`CalDavBackend`). Kierunek `both`: odczyt w każdym trybie, zapisy tylko w `execute` za bramką `executeAllowed` (`assertMode`, fail closed).
2. Google: Bearer przez `OAuth2Client`, `singleEvents=true`, paginacja `pageToken`, pomija `status=cancelled`. `id` = pierwsze 32 znaki klucza (base32hex), 409 zwraca istniejące zdarzenie. `respond` realizuje GET + zmiana `responseStatus` własnego uczestnika + PUT (brak `PATCH` w `HttpTransport`).
3. Graph: Bearer, `Prefer: outlook.timezone="UTC"`, `calendarView` z `$top=100`, paginacja `@odata.nextLink` (nextLink z innego hostu odrzucany), pomija `isCancelled`. `transactionId` (do 64 znaków) dla idempotencji; `respond` przez `POST /me/events/{id}/{accept|tentativelyAccept|decline}` (202 bez treści).
4. CalDAV: RFC 4791 przez `tsdav` (wstrzyknięta przez `createTsdavClient`), `PUT` z `If-None-Match: *` (412 to sukces), `update` z `If-Match: etag`; parser i budy iCalendar zgodne z RFC 5545.
5. Własny klucz idempotencji SHA-256 z treści zdarzenia (`eventKey`) nadawany w `CalendarConnector`; powtórzenie nie tworzy drugiego zdarzenia w żadnym z dostawców.
6. Treść zdarzeń (`description`, `attendees`) oznaczona `untrusted: true`, nie trafia do promptu bez guardrails.
7. Domyślnie `draft` bez sieci; `execute` wymaga `decisionRef` i flagi `ACOS_CALENDAR_ENABLED=1`.

## Alternatywy

- SDK poszczególnych dostawców zamiast wspólnego `HttpTransport`: odrzucone, bo `withRetry`/`mapHttpError`/`RecordingTransport` i `assertMode` z SDK dają spójną obsługę 429/5xx/retry i czyszczenie sekretów w nagraniach.
- Bez idempotencji: odrzucone, retry po 5xx mógłby zdublować zaproszenie/zdarzenie.

## Ryzyka

- Brak testu na żywo; kształt API wzięty z dokumentacji (data odczytu 2026-12-12).
- `respond` w Google wymaga odczytu całego zasobu i PUT (brak `PATCH`); przy dużych zdarzeniach to większa odpowiedź.
- Zależność `tsdav` instalowana przez Z1; logika CalDAV testowana przez wstrzyknięty `CalDavClient`, więc build/testy nie wymagają biblioteki.
- `CalDavBackend.respond` odczytuje 2 lata okna, by znaleźć zdarzenie po `id` (nieefektywne przy dużej liczbie zdarzeń).
