# ADR-0043: Płatności online PL przez Przelewy24 i PayU

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: plan konektorów IN/OUT (K15), K2 (weryfikatory podpisów P24/PayU), ADR-0044 (Stripe, port PaymentsPort)

## Kontekst

Procesy należności w Polsce wymagają linku do płatności online w PLN przez bramki krajowe, odczytu statusu i zwrotu. Wymóg: dwóch dostawców w jednym pakiecie, kierunek `out` (tryby draft/execute, bramka `executeAllowed`), podpisy webhooków po stronie K2 (commity a2e857f1, weryfikatory `Przelewy24Verifier`, `PayuVerifier`).

## Decyzja

1. Wspólny port `PaymentsPort` (`createPayment`, `refund`, `status`) jak w ADR-0044; dwóch klientów `Przelewy24Connector` i `PayuConnector implements Connector, PaymentsPort` oraz atrapy `FakePrzelewy24Connector`/`FakePayuConnector`.
2. Przelewy24: rejestracja transakcji `POST /api/v1/transaction/register` z podpisem SHA-384 `{sessionId, merchantId, amount, currency, crc}`; `providerRef` = `sessionId` (naturalna idempotencja u dostawcy); potwierdzenie płatności `verifyTransaction` (`PUT /api/v1/transaction/verify`) wyłącznie po notyfikacji `urlStatus` zweryfikowanej w K2; zwrot: brak operacji w podstawowym REST API, uczciwa odmowa zamiast udawania skutku (panel dostawcy).
3. PayU: OAuth2 client_credentials (client_id = POS ID, secret `payu:client_secret`) przez wspólny `OAuth2Client` z SDK; zamówienie `POST /api/v2_1/orders` (`totalAmount` w jednostkach głównych, `notifyUrl` wymagane), zwrot `POST /api/v2_1/orders/{orderId}/refunds`.
4. Idempotencja: deterministyczny SHA-256 jak w ADR-0044 (`przelewy24|...`, `payu|...`, `payu-refund|...`); retry tylko dla GET i zapisów z kluczem.
5. Tryby: domyślnie draft (zapisy rzucają błąd bez sieci), execute wymaga `executeAllowed=true` (fail closed); flaga `ACOS_PAYMENTS_PL_ENABLED`.
6. Treść webhooków po weryfikacji K2: `parsePrzelewy24Event`/`parsePayuEvent` wyciągają tylko identyfikatory/status/referencję (treść nieufna).
7. Kwoty w ACOS jako `bigint` w groszach; konwersja `toMajorUnits` tylko na granicy API (PayU totalAmount, P24 register).

## Konsekwencje

- Brak testu na żywo: fixture'y minimalne (brak odświeżonej dokumentacji online w czasie zadania; źródła: developers.przelewy24.pl, developers.payu.com, wzorce z K2). Pierwsze użycie wymaga sandboxów i zgody człowieka.
- Do potwierdzenia na sandboxie: forma `amount` w P24 register (przyjęto string "123.00" w jednostkach głównych, spójnie z notyfikacją urlStatus vK2), kolejność pól podpisu P24, statusy PayU.
- Zwroty P24 poza API: niedostępne przez konektor (jawna odmowa); jeśli proces tego wymaga, pojaw się osobne zadanie (panel/manual).

## Odrzucone alternatywy

- Osobne pakiety payments-p24 i payments-payu: dwa razy te same atrapy, manifesty i testy; plan przewiduje jeden pakiet `payments-pl` dla bramek PL.
- Oficjalne SDK dostawców: dodatkowe zależności i często TLS heavy; wystarczą trzy endpointy na dostawcę przez wspólny transport.
- Potwierdzanie płatności przez odpytywanie statusu bez webhooka: opóźnienia, limity i ryzyko braku potwierdzenia przy P24 (verify jest wymagane).
