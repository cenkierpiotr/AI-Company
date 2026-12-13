# Płatności online PL: Przelewy24 + PayU

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out (zapis płatności i zwrotów), webhooki przychodzą przez K2
Flaga: ACOS_PAYMENTS_PL_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny, brak wywołań zapisujących), execute (assertMode + bramka `executeAllowed`)
Procesy: brak przypisanych w katalogu processes/ (pole `processes` puste)
Wersja API: `przelewy24:v1;payu:v2_1` (przechowana w jednym polu manifestu), Przelewy24 REST v1 (https://developers.przelewy24.pl/), PayU REST v2_1 (https://developers.payu.com/europe/docs/)

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://developers.przelewy24.pl/ | odczyt offline wg K2, 2026-12-12 | POST /api/v1/transaction/register, GET /api/v1/transaction/status/{sessionId}, PUT /api/v1/transaction/verify; SHA-384 z JSON {sessionId, merchantId, amount, currency, crc} przy rejestracji i {merchantId,posId,sessionId,amount,originAmount,currency,orderId,methodId,statement,crc} przy notyfikacji |
| https://developers.payu.com/europe/docs/ | odczyt offline wg K2, 2026-12-12 | POST /api/v2_1/orders, GET /api/v2_1/orders/{orderId}, POST /api/v2_1/orders/{orderId}/refunds; OAuth2 client_credentials na /pl/standard/user/oauth/authorize; `totalAmount` w jednostkach głównych ("123.00"), `unitPrice` w groszach (liczba); `notifyUrl` wymagane; podpis notyfikacji `OpenPayU-Signature` weryfikuje K2 |
| wg K2 (a2e857f1) | apps/core/src/webhooks/inbound/verifiers/przelewy24.ts, payu.ts | weryfikatory podpisów: P24 (SHA-384 z CRC) i PayU (`OpenPayU-Signature`, second_key, MD5/SHA-1/SHA-256); użyte jako referencja i w testach |

Uwaga: dokumentacja Przelewy24/PayU nie była odświeżana online (brak sprawnego źródła w czasie zadania); struktura odpowiedzi w fixture'ach to przykłady minimalne odtworzone wg powyższych źródeł i weryfikatorów K2. Do potwierdzenia na sandboxie przed pierwszym użyciem: forma `amount` w register (string vs liczba, grosze vs jednostki główne), obecność `url` w odpowiedzi register, wartości statusów.

## Endpointy i uwierzytelnianie
- Przelewy24: baza wg konfiguracji (sandbox `https://sandbox.przelewy24.pl` lub produkcja `https://secure.przelewy24.pl`), nagłówek `X-API-KEY` z `SecretStore` pod nazwą `przelewy24:api_key`; `crc` (klucz do podpisu) z `SecretStore` pod nazwą `przelewy24:crc'.
- PayU: baza `https://secure.payu.com` (sandbox: `secure.snd.payu.com`), OAuth2 client_credentials (client_id = POS ID, secret z `SecretStore` pod nazwą `payu:client_secret`), token w nagłówku `authorization: Bearer` (przez wspólny `OAuth2Client` z SDK).

## Limity i kody błędów (mapowanie przez mapHttpError)
400/422 VALIDATION_FAILED, 401 UNAUTHENTICATED, 403 FORBIDDEN, 404 NOT_FOUND, 429 RATE_LIMITED (z `Retry-After`), 5xx UNAVAILABLE. Retry (`withRetry`) tylko dla zapisów z kluczem idempotencji i dla GET.

## Idempotencja
Nagłówek `idempotency-key` w każdym POST/PUT. Klucz = SHA-256 z `przelewy24|<referencja>|<kwota>|<waluta>` (P24) lub `payu|<referencja>|<kwota>|<waluta>` (PayU), a dla zwrotów z `payu-refund|<providerRef>|<kwota>`, chyba że wywołujący poda własny. W P24 dodatkowo `sessionId` (idempotencja naturalna u dostawcy) = klucz.

## Nieufna treść
Zdarzenia webhooków są nieufne (`untrusted`); `parsePrzelewy24Event`/`parsePayuEvent` wyciągają tylko identyfikatory, statusy i referencję po weryfikacji podpisu w K2, nie przekazują wolnego tekstu.

## Mapowanie na port ACOS
`PaymentsPort { createPayment(req): { redirectUrl; providerRef }; refund(providerRef, amountMinor); status(providerRef) }`.
- Przelewy24: `providerRef` = `sessionId` (i `idempotency-key`); `redirectUrl` = `url` z odpowiedzi register (fallback `https://secure.przelewy24.pl/trnRequest/<token>`). Zwrot: brak operacji w podstawowym REST API (uczciwa odmowa z komunikatem, panel dostawcy); status: GET /transaction/status; potwierdzenie płatności (`verifyTransaction`) wyłącznie po webhooku z K2.
- PayU: `providerRef` = `orderId`; `redirectUrl` = `redirectUri`; zwrot przez POST /orders/{id}/refunds z kwotą w jednostkach głównych; status: GET /orders/{id}. `totalAmount`/`amount` w jednostkach głównych ("123.00"), `unitPrice` w products w groszach (liczba).

## Fixture'y
`packages/connectors/payments-pl/test/fixtures/responses.json`: minimalne przykłady odpowiedzi wg powyższych źródeł (2026-12-12); identyfikatory przykładowe, bez sekretów.

## Uwagi dla Z1
- Zależności: `@acos/connector-sdk`, `@acos/contracts` (workspace), `zod`; linki workspace w node_modules pakietu (jak w payments-stripe).
- Test używa relatywnych importów `Przelewy24Verifier` i `PayuVerifier` z `apps/core/src/webhooks/inbound/verifiers/` (brak pakietu workspace dla core).
- compose.ts i module-flags.ts: dopisać flagę `ACOS_PAYMENTS_PL_ENABLED`, konektor `payments-pl`.
- Nazwa flagi i `apiVersion` w manifeście są jedna na obu dostawców (wspólny manifest pakietu `payments-pl`).

## Wynik
- Port `PaymentsPort`, `Przelewy24Connector`/`PayuConnector implements Connector, PaymentsPort`, `FakePrzelewy24Connector`/`FakePayuConnector`, `parsePrzelewy24Event`/`parsePayuEvent` (dla K2); manifest `ACOS_PAYMENTS_PL_ENABLED`, wersja API przypinięta.
- 22 testy kontraktowe PASS (`vitest run`, fixture'y bez sieci), `tsc` build OK (tsconfig.build.json); zgodność z K2: podpis P24 urlStatus i OpenPayU-Signature odtworzony w testach identycznie jak weryfikatory K2.
- Status: zbudowany wg dokumentacji, niezweryfikowany na żywo (brak sandboxów P24/PayU, nic nie wysłano). Do potwierdzenia na żywo: forma `amount` P24 register, kolejność pól podpisu P24, statusy PayU REFUNDED/CANCELED, realny format `redirectUri`.
