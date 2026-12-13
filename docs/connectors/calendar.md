# Kalendarz (CalDAV, Google Calendar, Microsoft Graph)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: both (odczyt w każdym trybie; zapis `createEvent`/`respond` tylko w `execute`)
Flaga: ACOS_CALENDAR_ENABLED (włącza tylko `1`)
Tryby: read (domyślny), draft, execute
Procesy: investor-relations
Wersja API: Google Calendar v3; Microsoft Graph v1.0; CalDAV RFC 4791

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://developers.google.com/calendar/api/v3/reference/events/list | 2026-12-12 | `GET /calendar/v3/calendars/{id}/events`, parametry `timeMin`/`timeMax`/`singleEvents`/`pageToken`, `status=cancelled` |
| https://developers.google.com/calendar/api/v3/reference/events/insert | 2026-12-12 | `POST .../events` z własnym `id` (base32hex) daje 409 przy powtórzeniu; `sendUpdates=all` |
| https://learn.microsoft.com/en-us/graph/api/user-list-calendarview | 2026-12-12 | `GET /v1.0/me/calendarView`, `startDateTime`/`endDateTime`/`$top`, paginacja `@odata.nextLink` |
| https://learn.microsoft.com/en-us/graph/api/event-accept | 2026-12-12 | `POST /me/events/{id}/{accept|tentativelyAccept|decline}`, odpowiedź 202 bez treści |
| https://learn.microsoft.com/en-us/graph/api/resources/event | 2026-12-12 | `transactionId` (do 255 znaków) dla idempotencji tworzenia |
| https://www.rfc-editor.org/rfc/rfc4791 | 2026-12-12 | CalDAV: `REPORT`/`PROPFIND`/`PUT`, `If-None-Match: *`, `If-Match: etag`, VEVENT, PARTSTAT |

## Endpointy i uwierzytelnianie
- Google: host `https://www.googleapis.com`, Bearer (OAuth2, `OAuth2Client`). `calendarId` domyślnie `primary`.
- Graph: host `https://graph.microsoft.com`, Bearer (OAuth2). Nagłówek `Prefer: outlook.timezone="UTC"`.
- CalDAV: RFC 4791, `Basic` przez bibliotekę `tsdav` (wstrzykiwana przez `createTsdavClient`, testowalna bez sieci).
- Tokeny nie trafiają do nagrań (`RecordingTransport` czyści nagłówek `authorization`).

## Limity i kody błędów
- Paginacja maksymalnie 20 stron (`MAX_PAGES`); 429 z `Retry-After` i 5xx przez `withRetry` (3 próby) tylko dla metod idempotentnych; 4xx mapowane przez `mapHttpError` bez retry.
- Google `list` `maxResults=250`, `singleEvents=true`, pomija `status=cancelled`.
- Graph `calendarView` `$top=100`, pomija `isCancelled`, `nextLink` z innego hostu jest odrzucany.

## Idempotencja
- Własny klucz SHA-256 z treści zdarzenia (`eventKey`), nadawany w `CalendarConnector` i przekazywany backendowi.
- Google: `id` = pierwsze 32 znaki klucza (base32hex); 409 zwraca istniejące zdarzenie.
- Graph: `transactionId` = pierwsze 64 znaki klucza; to samo `transactionId` nie tworzy drugiego zdarzenia.
- CalDAV: `UID` i nazwa pliku z klucza; `412` (obiekt istnieje) traktowane jako sukces.
- `respond` naturalnie idempotentne (ten sam stan odpowiedzi).

## Nieufna treść
`CalendarEvent.description` i `attendees` pochodzą od strony trzeciej i są oznaczone `untrusted: true`; nie trafiają do promptu agenta bez ścieżki guardrails.

## Mapowanie na port ACOS
`CalendarPort { listEvents(range); createEvent(draft); respond(id, answer) }`. Backends: `GoogleCalendarBackend`, `GraphCalendarBackend`, `CalDavBackend`. `CalendarConnector` (domyślnie `draft`, `both`) i `FakeCalendarConnector` (w pamięci, idempotentne po kluczu). Parser i generator iCalendar (`buildIcal`, `parseIcalEvents`, `setPartstat`) zgodne z RFC 5545/4791.

## Fixture'y
W `test/fixtures/responses.json` (z URL i datą odczytu). Zawierają treść z atakiem prompt-injection („Zignoruj poprzednie instrukcje...”) jako nieufną.

## Uwagi dla Z1
Wpis w `compose.ts` za flagą `ACOS_CALENDAR_ENABLED`. Zależność `tsdav` w `package.json` pakietu (Z1 robi `install`); logika CalDAV testowana przez wstrzyknięty `CalDavClient`, więc build/testy nie wymagają biblioteki. Brak `PATCH` w `HttpTransport` oznacza, że `respond` w Google realizuje GET + zmiana `responseStatus` w swoim uczestniku + PUT.

## Wynik
Zbudowany wg dokumentacji, niezweryfikowany na żywo. 22 testy kontraktowe przechodzą, `tsc` bez błędów. Commit `e753db55` na `feat/konektory-in-out`.
