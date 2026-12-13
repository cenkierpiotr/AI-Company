# ADR-0044: Płatności online przez Stripe

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: plan konektorów IN/OUT (K16), K2 (weryfikator podpisu Stripe), ADR-0032

## Kontekst

Procesy należności potrzebują linku do płatności online, odczytu jej statusu i zwrotu. Konektor jest kierunku `out`, więc obowiązują tryby draft/execute i bramka `executeAllowed`.

## Decyzja

1. Port `PaymentsPort` (`createPayment`, `refund`, `status`), klient `StripeConnector` na `HttpTransport` i `SecretStore` (sekret `stripe:secret_key`), atrapa `FakeStripeConnector`.
2. Płatność przez Checkout Session (`mode=payment`, strona hostowana przez Stripe): `redirectUrl` = `url` sesji, `providerRef` = id sesji. Dane karty nigdy nie trafiają do ACOS.
3. Wersja API przypięta stałą `API_VERSION` (`2026-11-18.endive`) i nagłówkiem `Stripe-Version`; test pilnuje nagłówka.
4. Każdy POST ma `Idempotency-Key` (deterministyczny SHA-256 z referencji, kwoty, waluty lub providerRef i kwoty zwrotu). Retry przy 429/5xx/timeout tylko dla GET i POST z kluczem.
5. Domyślnie tryb draft: zapisy rzucają błąd bez wywołań sieci. Tryb execute wymaga `executeAllowed=true` (fail closed), flaga `ACOS_PAYMENTS_STRIPE_ENABLED`.
6. Potwierdzenie płatności wyłącznie z webhooka zweryfikowanego `StripeVerifier` (K2); `parseStripeEvent` wyciąga tylko id, typ, referencję. Treść zdarzenia jest nieufna.

## Konsekwencje

- Brak testu na żywo: fixture'y pochodzą z dokumentacji (docs.stripe.com, odczyt 2026-12-12); pierwsze użycie wymaga sandboxa Stripe i zgody człowieka.
- Zmiana wersji API wymaga przeglądu changelogu Stripe i aktualizacji fixture'ów.

## Odrzucone alternatywy

- PaymentIntents z Elements: wymaga front-endu i obsługi danych płatniczych po stronie klienta.
- Oficjalny SDK `stripe`: dodatkowa zależność; wystarczą trzy endpointy przez wspólny transport.
- Potwierdzanie płatności przez odpytywanie bez webhooka: opóźnienia i limity zapytań.
