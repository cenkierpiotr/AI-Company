# Bank: inicjowanie płatności PSD2 PIS (bank-exec) i plik PAIN.001 (bank-draft)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_BANK_EXEC_ENABLED (bank-exec), ACOS_BANK_DRAFT_ENABLED (bank-draft); włącza tylko `1`
Tryby: bank-draft = draft (plik PAIN.001 do ręcznego wgrania); bank-exec = execute (assertMode + decisionRef + akceptacja `critical`)
Procesy: p2p, payroll-monthly
Wersja API: Berlin Group NextGenPSD2 `v1`, PolishAPI `v3_0.1`, PAIN `pain.001.001.03`

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://www.berlin-group.org/nextgenpsd2-downloads | 2026-12-12 | `POST /v1/payments/{product}`, nagłówki TPP-Redirect-URI, `_links.scaRedirect`, `transactionStatus` ISO 20022 |
| https://docs.polishapi.org/ver3.0/PolishAPI-ver3_0.yaml | 2026-12-12 | `/auth/authorize`, `/auth/token`, `/payments/domestic`, `getPayment`, `generalStatus`, X-JWS-SIGNATURE |
| https://www.iso20022.org/message_archive.page | 2026-12-12 | struktura pain.001.001.03 (GrpHdr, PmtInf, CdtTrfTxInf) |

Uwaga: dokumentacje opisują wzorce; każdy bank (ASPSP) ma własne odchylenia, adres bazowy i wymogi rejestracji TPP (certyfikaty eIDAS QWAC/QSealC). Zakres ścieżek PolishAPI wymaga potwierdzenia na dokumentacji konkretnego banku.

## Endpointy i uwierzytelnianie
- Berlin Group: `POST /v1/payments/sepa-credit-transfers` (inne produkty jawnie), status `GET .../{paymentId}/status`. Opcjonalny Bearer z SecretStore (`bank-exec/psd2-bearer-token`), podpis żądań przez wstrzyknięty `RequestSigner` (QSealC).
- PolishAPI: dwuetapowo. `initiate` wysyła `authorize` (scope `pis`) i zwraca `authorizationUrl`; po SCA klienta `complete(providerRef, code)` wymienia kod na token i wywołuje `payments/domestic`. Każde żądanie wymaga podpisu JWS (`RequestSigner`), brak podpisu = błąd bez wywołania. Token statusu: SecretStore (`bank-exec/polishapi-access-token`).
- Klucze i certyfikaty wyłącznie przez SecretStore/Signer, nigdy w kodzie ani logach.

## Limity i kody błędów
Adnotacja dla `bank-draft` (manifest wskazuje ten dokument): brak HTTP, test 429 nie dotyczy (generuje tylko plik pain.001). Poniższe kody dotyczą `bank-exec`.
`mapHttpError`: 400/422 VALIDATION_FAILED, 401 UNAUTHENTICATED, 403 FORBIDDEN, 404 NOT_FOUND, 429 RATE_LIMITED (retry z `Retry-After`), 5xx UNAVAILABLE. POST inicjacji NIE jest powtarzany po 5xx/timeoucie (ryzyko dubletu; dalsze działanie przez status). Status (GET) ponawiany przy 429/5xx.

## Idempotencja
`idempotencyKey` => deterministyczny `X-Request-ID` (`requestIdFromKey`) oraz mapa klucz->wynik w konektorze (także przy wywołaniach równoległych). Test: dwa razy to samo = jedno wywołanie banku, `reused: true`. Stan jest w pamięci procesu; trwałość klucza po restarcie zapewnia handler `cmd.payment.execute` w core (istniejący `executionIdempotencyKey`).

## Nieufna treść
Dane od banku (nazwy, tytuły, statusy) nie trafiają do promptu agenta; wyjście to wyłącznie znormalizowane statusy i `authorizationUrl`. Tytuł i nazwa odbiorcy w PAIN.001 są escapowane i oczyszczane ze znaków sterujących.

## Mapowanie na port ACOS
`PaymentInitiationPort { initiate, complete, status }` (`Psd2PaymentConnector`), obok istniejącego `BankExecPort` (bez zmian: `executePayment`, `compensate`, `NIGHT_QUIET`). Bramki: `executeAllowed`, `decisionRef`, akceptacja `zone: critical`, cisza nocna 19:00-06:55. SCA/redirect: `authorizationUrl`, status przez polling (`status`) lub webhook K2. bank-draft: `generatePain001()` zwraca XML, sumę kontrolną i SHA-256, bez wysyłki.

## Fixture'y
Inline w `packages/connectors/bank-exec/test/psd2.contract.test.ts` (przykłady z dokumentacji, URL i data w komentarzu) oraz `packages/connectors/bank-draft/test/pain001.test.ts`. Nagrań z żywego banku brak.

## Uwagi dla Z1
- `bank-exec/package.json`: dodano zależność `@acos/contracts` (workspace); wymaga `pnpm install` (link `node_modules/@acos/contracts`).
- Wpis do `compose.ts`/`module-flags.ts`: flagi `ACOS_BANK_EXEC_ENABLED`, `ACOS_BANK_DRAFT_ENABLED` już istnieją; podłączyć `connectorManifest` z obu pakietów.
- `iban.ts` jest zduplikowany w obu pakietach (brak zależności między konektorami).

## Wynik (K4, 2026-12-12)
- Zrealizowane: `bank-exec` (PSD2 PIS: Berlin Group NextGenPSD2 v1 + PolishAPI v3, `PaymentInitiationPort` za `Psd2PaymentConnector`, idempotencja `X-Request-ID`, 429/5xx, cisza nocna, bramki `executeAllowed`/`decisionRef`/akceptacja `critical`) oraz `bank-draft` (generator PAIN.001.001.03 z walidacją IBAN mod97, SHA-256 i sumą kontrolną, tryb `draft`).
- Testy: `~/scripts/test-lock.sh pnpm exec vitest run packages/connectors/bank-exec packages/connectors/bank-draft` = 38/38 PASS (bank-exec: 21 PSD2 + 429/5xx/idempotencja/bramki; bank-draft: PAIN.001 + mod97).
- Status: zbudowany wg dokumentacji, niezweryfikowany na żywo (brak konta TPP/certyfikatów eIDAS).
- Uwaga do Z1: symlink `node_modules/@acos/contracts` w `bank-exec` jest uszkodzony (wskaźnik `../../../contracts`, poprawny `../../../../contracts`) - naprawa wymaga `pnpm install`; tsc w tym pakiecie do Z1. Symlink nie jest w ścieżkach K4.
- ADR: `docs/adr/0032-bank-psd2-pis-i-pain001.md`.
