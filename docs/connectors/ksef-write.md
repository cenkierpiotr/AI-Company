# KSeF zapis (ksef-write)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_KSEF_WRITE_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny), execute (assertMode + decisionRef + zatwierdzenie człowieka `approvedBy`)
Procesy: order-to-cash
Wersja API: 2.11.0 (`KSEF_WRITE_API_VERSION`), https://api-test.ksef.mf.gov.pl/docs/v2/index.html

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://github.com/CIRFMF/ksef-docs/blob/main/sesja-interaktywna.md | 2026-12-12 | przepływ sesji online: otwarcie, wysyłka faktury, zamknięcie |
| https://github.com/CIRFMF/ksef-docs/blob/main/faktury/sesje/sesja-sprawdzenie-stanu-i-pobranie-upo.md | 2026-12-12 | statusy faktury (100, 150, 200, 440 i błędy), pobranie UPO |
| https://github.com/CIRFMF/ksef-docs/blob/main/offline/korekta-techniczna.md | 2026-12-12 | `offlineMode`, `hashOfCorrectedInvoice` (korekta techniczna faktury offline) |
| https://api-test.ksef.mf.gov.pl/docs/v2/openapi.json | 2026-12-12 | ścieżki, kształty żądań, wersja 2.11.0 |
| schemat_FA(3)_v1-0E.xsd, UPO v4-3 (repozytorium ksef-docs) | 2026-12-12 | kopie w `test/fixtures` |

## Endpointy i uwierzytelnianie
Uwierzytelnianie i odnawianie sesji (Bearer, 401) realizuje wstrzyknięty `KsefAuthedRequester` (w produkcji `KsefApiSource` z `ksef-read`). Token KSeF pochodzi z `SecretStore`, nie jest logowany.
1. `POST /sessions/online` (formCode FA (3), 1-0E, klucz symetryczny zaszyfrowany RSA-OAEP, IV) zwraca `referenceNumber` sesji.
2. `POST /sessions/online/{ref}/invoices` (faktura szyfrowana AES-256-CBC, skróty i rozmiary) zwraca `referenceNumber` faktury.
3. `GET /sessions/{ref}/invoices/{invRef}`: odpytywanie statusu (100 i 150 trwają, 200 sukces z `ksefNumber`, 440 duplikat, pozostałe odrzucenie).
4. `GET .../upo` (XML), dla duplikatu `GET /sessions/{sess}/invoices/ksef/{nr}/upo`.
5. `POST /sessions/online/{ref}/close` zawsze w `finally`.
Każde żądanie niesie `x-error-format: problem-details`. Tryby offline24 i awaryjny: faktura wystawiona wcześniej, wysyłana z `offlineMode=true`; korekta techniczna dodaje `hashOfCorrectedInvoice` (SHA-256 Base64, `sha256Base64`).

## Limity i kody błędów (mapowanie przez mapHttpError)
Odpowiedzi spoza 2xx przechodzą przez `mapHttpError`: 401 UNAUTHENTICATED, 403 FORBIDDEN, 429 RATE_LIMITED z `Retry-After`, 5xx UNAVAILABLE. Retry (`withRetry`) tylko dla operacji bezpiecznych: status, UPO, wysyłka faktury (duplikat wykrywa KSeF po skrócie pliku, status 440). Otwarcie i zamknięcie sesji bez retry. Brak rozstrzygnięcia po `maxPolls` odpytaniach: `PROCESSING_TIMEOUT`.

## Idempotencja (klucz, test "dwa razy to samo = jeden skutek")
`ksefIdempotencyKey` (skrót treści) pozostaje; transport pamięta wynik per klucz, a duplikat po stronie KSeF (440) zwraca numer i UPO oryginału z `reused=true`. Testy: "dwa razy ten sam klucz = jedna wysyłka", "duplikat 440".

## Nieufna treść (taint/untrusted, ścieżka guardrails)
Konektor tylko wysyła. Odpowiedzi MF są parsowane przez strażniki typów; kształt niezgodny ze schematem to błąd (502), nie zgadywanie. Opisy statusów trafiają do komunikatu błędu, nie do promptu.

## Mapowanie na port ACOS
Bez zmian publicznego API: `KsefWriteConnector implements Connector, KsefWritePort` (`submitInvoice`, korekty z `ALREADY_CORRECTED`, `NIGHT_QUIET` 19:00-06:55). `HttpKsefWriteTransport implements KsefWriteTransport` zastępuje `FakeKsefWriteServer`. Przed wysyłką `checkFa3Structure` (kontrola strukturalna: przestrzeń nazw, sekcje, P_1, P_2, limit 1 MB, bez DOCTYPE/ENTITY). To nie jest pełna walidacja XSD: brak walidatora XSD w zależnościach, pełną walidację wykonuje KSeF (statusy 430/450). XSD leży w `test/fixtures` i jest sprawdzane pod kątem przestrzeni nazw.

## Fixture'y (źródło, URL, data)
`test/fixtures/schemat_FA3_v1-0E.xsd`, `upo-v4-3.xsd`: repozytorium CIRFMF/ksef-docs, odczyt 2026-12-12. Odpowiedzi w teście: kształty z `sesja-interaktywna.md` i dokumentu o statusach (2026-12-12).

## Uwagi dla Z1
- Dodać `ACOS_KSEF_WRITE_ENABLED` do `module-flags.ts` i wpis do `compose.ts`: `new HttpKsefWriteTransport({ requesterFor: (token) => <KsefApiSource z ksef-read>, newCrypto: () => createSessionCrypto(cert z /security/public-key-certificates) })`.
- Pakiet nie importuje `ksef-read` (interfejsy `KsefAuthedRequester` i `KsefSessionCrypto` są lokalne), więc nie ma nowej zależności npm.
- Cykl importów `index.ts` <-> `http-transport.ts` jest bezpieczny (użycie klasy dopiero w czasie wywołania).

## Wynik
Zbudowane: `HttpKsefWriteTransport`, `fa3-check`, manifest, kod `PROCESSING_TIMEOUT`, testy kontraktowe (`test/http-transport.contract.test.ts`), ADR 0033. Niezweryfikowane na żywo (brak tokenu i środowiska testowego).
Commit `dac8d2bb` (gałąź `feat/konektory-in-out`). Testy: 25/25 PASS (`packages/connectors/ksef-write`, 2 pliki: `ksef-write.contract.test.ts` + `http-transport.contract.test.ts`); `tsc` build i `eslint` bez błędów.
