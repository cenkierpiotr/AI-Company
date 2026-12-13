# e-Deklaracje (edeklaracje)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_EDEKLARACJE_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny), execute (assertMode + decisionRef + zatwierdzenie człowieka `approvedBy`)
Procesy: authority-filing
Wersja API: e-Deklaracje WE-WY 2.4 (SOAP 1.1), https://www.podatki.gov.pl/e-deklaracje/dokumentacja-it/

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://www.podatki.gov.pl/e-deklaracje/dokumentacja-it/ | 2026-12-12 | wejście do dokumentacji IT usługi e-Deklaracje |
| Specyfikacja WE-WY e-Deklaracje v2.4 (wersja produkcyjna i testowa, opublikowana na podatki.gov.pl) | 2026-12-12 | endpoint `POST /uslugi/dokumenty`, akcje SOAP `sendDocument`, `sendUnsignDocument`, `requestUPO`; kształt odpowiedzi `refId`, `status`, `statusOpis`, `upo` (CDATA) |
| Grupy statusów bramki (1xx błędy, 2xx poprawne, 3xx w toku, 4xx odrzucone; 101/102 ponów) | 2026-12-12 | klasyfikacja `classifyStatus` i mapowanie na `pending/accepted/rejected/gate_error/resend` |

## Endpointy i uwierzytelnianie
Jeden endpoint `POST /uslugi/dokumenty` (produkcja: `https://bramka.e-deklaracje.mf.gov.pl`, test: `https://test-bramka.edeklaracje.gov.pl`), SOAP 1.1 z `soapaction`.
1. `sendDocument`: dokument podpisany XAdES lub PKIK#7; podpis wykonuje wstrzyknięty `DocumentSigner` (klucz z `SecretStore`, nigdy w kodzie).
2. `sendUnsignDocument`: dokument niezapisany z `<DaneAutoryzujace>` lub `<DaneAutoryzujaceVAP>` jako ostatnim elementem; opcjonalnie `language` (pl/en/de) i `signatureType` (PIT/MPO).
3. `requestUPO`: pobranie potwierdzenia (UPO) po numerze referencyjnym; jedyna operacja z retry (`withRetry`, idempotentne).
Uwierzytelnienie przez dane autoryzujące w dokumencie lub certyfikat w `DocumentSigner`; nagłówek `authorization` nigdy nie trafia do nagrania transportu (test).

## Limity i kody błędów (mapowanie przez mapHttpError)
Odpowiedzi spoza 2xx przechodzą przez `mapHttpError`: 4xx = odrzucenie akcyjne (419 i inne), 429 = RATE_LIMITED z `Retry-After` bez ponowienia wysyłki, 5xx i timeout = `OUTCOME_UNKNOWN`. Wysłanie dokumentu NIE jest powtarzane automatycznie: powtórzone `sendDocument` mogłoby złożyć deklarację dwa razy. Niepewny wynik (5xx/timeout, nieczytelna odpowiedź) blokuje ponowienie do sprawdzenia w e-Deklaracjach przez człowieka.

## Idempotencja (klucz, test "dwa razy to samo = jeden skutek")
`FilingLedger` per `draftId` (skrót `period|treść`): stan `sending` blokuje drugie wysłanie (`OUTCOME_UNKNOWN`), `sent`/`accepted` zwraca wynik z `reused=true`. Po odrzuceniu (4xx) rekord jest usuwany, więc poprawiony dokument może być złożony. Testy: drugie `submit` = `reused=true` i jeden request; `5xx` + `sending` blokuje ponowienie.

## Nieufna treść (taint/untrusted, ścieżka guardrails)
Konektor tylko wysyła i parsuje odpowiedzi bramki przez strażniki typów (zod + regex). Opisy statusów trafiają do komunikatu błędu, nie do promptu agenta. Treść XML docelowa dociera z ksiąg, nie z wejścia użytkownika.

## Mapowanie na port ACOS
Bez zmian publicznego API: `EdeklaracjaPort { prepareFiling; submit }` i `FakeEdeklaracjaConnector` (tryb draft) zostają. `HttpEdeklaracjaConnector implements Connector, EdeklaracjaPort` (konstruktor: `HttpTransport`, tryb, `gates`, `decisionRef`, `signing`, `ledger`). `assertMode` w konstruktorze; `API_VERSION` stała. `prepareFiling` waliduje okres, form, korzeń `Deklaracja` i obecność `DaneAutoryzujace` dla trybu `authData`.

## Fixture'y (źródło, URL, data)
Odpowiedzi w `test/edeklaracje.contract.test.ts` zbudowane wg kształtów WE-WY v2.4 (2026-12-12): `sendUnsignDocumentResponse`, `requestUPOResponse` z `refId`/`status`/`statusOpis`/`upo` (CDATA). Bez plików XSD (brak w katalogu fixtures; walidację struktury wykonuje bramka MF).

## Uwagi dla Z1
- Dodać `ACOS_EDEKLARACJE_ENABLED` do `module-flags.ts` i wpis w `compose.ts`: `new HttpEdeklaracjaConnector({ transport: <FetchHttpTransport z SDK>, mode, gates, decisionRef, signing: { kind: 'authData' | 'xades', signer }, ledger: <PostgresFilingLedger z Z1> })`.
- `DocumentSigner` (XAdES/PKCS#7) i trwały `FilingLedger` implementuje Z1 z `SecretStore` i Postgrem; pakiet deklaruje je jako interfejsy (domyślnie `InMemoryFilingLedger`), bez nowej zależności npm.
- Przesunięcie `ACOS` w `module-flags.ts` dla flagi edeklaracje należy do Z1, nie do K6.

## Wynik
Zbudowane: `HttpEdeklaracjaConnector`, `gate.ts` (SOAP WE-WY, parser, `classifyStatus`), `manifest.ts`, tryby draft/execute, testy kontraktowe `test/edeklaracje.contract.test.ts`, ADR 0034. 35 testów w pakietach edeklaracje + jpk zielone. Niezweryfikowane na żywo (brak tokenu i środowiska testowego bramki MF). Hash commita i liczba testów: patrz wpis w `.ai/LOG.md`.
