# Płatności online: Stripe

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out (zapis płatności i zwrotów), webhooki przychodzą przez K2
Flaga: ACOS_PAYMENTS_STRIPE_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny, brak wywołań zapisujących), execute (assertMode + bramka `executeAllowed`)
Procesy: brak przypisanych w katalogu processes/ (pole `processes` puste)
Wersja API: `2026-11-18.endive` (https://docs.stripe.com/api/versioning), przypięta stałą `API_VERSION` i nagłówkiem `Stripe-Version`

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://docs.stripe.com/api/checkout/sessions/create | 2026-12-12 | POST /v1/checkout/sessions, parametry mode, line_items, success_url, cancel_url, client_reference_id, metadata; pola odpowiedzi id, url, status, payment_status, payment_intent |
| https://docs.stripe.com/api/payment_intents/create | 2026-12-12 | kodowanie form-urlencoded, kwota w najmniejszej jednostce waluty, waluta małymi literami, wersja API w nagłówku |
| https://docs.stripe.com/api/refunds/create | 2026-12-12 | POST /v1/refunds, parametry payment_intent, amount, reason; pola odpowiedzi id, status, amount, payment_intent |
| https://docs.stripe.com/webhooks#verify-manually | wg K2 (a2e857f1) | nagłówek `Stripe-Signature`, tolerancja 5 min; weryfikator w `apps/core/src/webhooks/inbound/verifiers/stripe.ts` |

## Endpointy i uwierzytelnianie
- Baza `https://api.stripe.com`. Uwierzytelnianie: `Authorization: Bearer <klucz tajny>`; klucz z `SecretStore` pod nazwą `stripe:secret_key`, nigdy w kodzie, logach ani nagraniach.
- `POST /v1/checkout/sessions` (płatność hostowana, `mode=payment`), `GET /v1/checkout/sessions/{id}`, `POST /v1/refunds`.
- Ciało żądań: `application/x-www-form-urlencoded`, zagnieżdżenia `line_items[0][price_data][...]`.

## Limity i kody błędów (mapowanie przez mapHttpError)
400/422 VALIDATION_FAILED, 401 UNAUTHENTICATED, 403 FORBIDDEN, 404 NOT_FOUND, 429 RATE_LIMITED (z `Retry-After`), 5xx UNAVAILABLE. Retry (`withRetry`) tylko dla zapisów z kluczem idempotencji i dla GET.

## Idempotencja
Nagłówek `Idempotency-Key` w każdym POST. Klucz = SHA-256 z `stripe|<referencja>|<kwota>|<waluta>` (płatność) lub `stripe-refund|<providerRef>|<kwota>` (zwrot), chyba że wywołujący poda własny. Test: to samo wywołanie dwa razy wysyła ten sam klucz.

## Nieufna treść
Zdarzenia webhooków są nieufne (`untrusted`); `parseStripeEvent` wyciąga tylko id, typ i status z ciała po weryfikacji podpisu, nie przekazuje wolnego tekstu do promptów.

## Mapowanie na port ACOS
`PaymentsPort { createPayment(req): { redirectUrl; providerRef }; refund(providerRef, amountMinor); status(providerRef) }`. `providerRef` = id sesji Checkout (`cs_...`). Zwrot przyjmuje `cs_...` (pobiera `payment_intent`) lub `pi_...`. Kwoty jako `bigint` w jednostkach mniejszych.

## Fixture'y
`packages/connectors/payments-stripe/test/fixtures/responses.json`: przykłady odpowiedzi z dokumentacji powyżej (2026-12-12); identyfikatory skrócone/przykładowe, bez sekretów.

## Uwagi dla Z1
- Zależności: `@acos/connector-sdk`, `@acos/contracts` (workspace), `zod`; link workspace już jest w node_modules pakietu.
- Test używa relatywnego importu `StripeVerifier` z `apps/core/src/webhooks/inbound/verifiers/stripe.ts` (brak pakietu workspace dla core).
- compose.ts i module-flags.ts: dopisać flagę `ACOS_PAYMENTS_STRIPE_ENABLED`, konektor `payments-stripe`.

## Wynik
- Port `PaymentsPort`, `StripeConnector implements Connector, PaymentsPort`, `FakeStripeConnector`, `parseStripeEvent` (dla K2); manifest `ACOS_PAYMENTS_STRIPE_ENABLED`, wersja API przypięta.
- 14 testów kontraktowych PASS (`vitest run`, fixture'y bez sieci), `tsc` build OK; importy zgodne z SDK (`SecretStore` z `oauth2.ts`, `mapHttpError`/`withRetry`/`assertMode` z `errors.ts`/`retry.ts`/`mode.ts`).
- Status: zbudowany wg dokumentacji, niezweryfikowany na żywo (brak sandboxa Stripe, nic nie wysłano).
