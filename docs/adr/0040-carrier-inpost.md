# ADR-0040: Konektor kurierski InPost ShipX (carrier-inpost)

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: ADR-0039 (ERP zapis), `docs/connectors/carrier-inpost.md`, `processes/logistics-fulfilment.yaml`

## Kontekst

Proces `logistics-fulfilment` po zatwierdzeniu człowieka (intenty `intent.logistics.pickup`) wymaga zlecenia odbioru, utworzenia przesyłki, etykiety i śledzenia u przewoźnika. Port `CarrierPort` (Z0c) rozszerzono o `createShipment`, `getLabel`, `track`. K12 implementuje klienta dla InPost ShipX.

## Decyzja

1. Konektor `out`, tryb domyślny `draft`, flaga `ACOS_CARRIER_INPOST_ENABLED` (włącza tylko `1`). `execute` tylko przez `assertMode` i `decisionRef`; bramka `executeAllowed` blokuje `execute` bez zgody.
2. Klient `InpostShipxConnector` na wstrzykniętym `HttpTransport`, sekrecie tokenu w `SecretStore` (klucz `inpost:shipx:token`), stałej `API_VERSION = v1` i linku do dokumentacji.
3. Zapis `createShipment` idempotentny po `idempotencyKey` (`IdempotencyStore`, produkcyjnie Postgres przez Z1). Numery listów nadawane asynchronicznie: klient dopytuje `GET /v1/shipments/{id}` do skutku, bez ponownego POST.
4. Zapis (POST) powtarzany tylko przy 429 (zadanie odrzucone, brak skutku), nie przy 5xx; odczyt (GET) idempotentny przez `withRetry`. Kody błędów przez `mapHttpError`.
5. Adresy jako opaque referencje w `ShipmentRequest`; dane osobowe rozwiązuje `PartyResolver`. Treść z śledzenia (`origin_status`, `agency`) przez `sanitizeExternalText` (znaki sterujące usunięte, długość ograniczona), nigdy do promptu bez guardrails.
6. Zależności: `@acos/connector-sdk`, `@acos/contracts`, `@acos/connector-carrier` (workspace). Wspólny kontrakt `runCarrierContract` (Z0c) uruchomiony na kliencie z atrapą serwera ShipX.

## Konsekwencje

- 21 testów kontraktowych na fixture'ach z dokumentacji; brak testu na żywo (brak kont testowych). Niezweryfikowane: aktualne adresy endpointów i format etykiety (PDF vs ZPL), lista statusów ShipX rośnie (niezmapowane statusy trafiają do `in_transit`).

## Odrzucone alternatywy

- Adresy w typach portu: dane osobowe w kodzie i logach - odrzucone, `PartyResolver` trzyma je w serwisie źródłowym.
- Powtarzanie POST przy 5xx: ryzyko duplikatu przesyłki - odrzucone, tylko 429 jest bezpieczne.
- Checkpoint w pamięci jako domyślny: duplikat po restarcie - produkcja trzyma `IdempotencyStore` w Postgresie.
