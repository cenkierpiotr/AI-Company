# carrier-inpost (InPost ShipX)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_CARRIER_INPOST_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny), execute (assertMode + decisionRef)
Procesy: logistics-fulfilment
Wersja API: v1, https://dokumentacja-inpost.atlassian.net/wiki/spaces/PL/overview

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://dokumentacja-inpost.atlassian.net/wiki/spaces/PL/overview | 2026-12-12 (z wiedzy, nie pobrano) | Struktura ShipX: organizacje, przesyłki, etykiety, śledzenie, usługi (`inpost_courier_standard`, `inpost_locker_*`). |
| https://api-shipx-pl.easypack24.net/v1/statuses | 2026-12-12 (pobrano, HTTP 200) | Pełna lista statusów przesyłki (`created`, `offers_prepared`, `offer_selected`, `confirmed`, `out_for_delivery`, `delivered`, `claimed`, `missing`, `canceled`, `other`, ...), z której zbudowano `mapShipxStatus`. |
| https://sandbox-api-shipx-pl.easypack24.net/v1/statuses | 2026-12-12 (pobrano, HTTP 200) | Tożsama lista statusów w sandboxie; potwierdza segment `v1` i hosty prod/sandbox. |

## Endpointy i uwierzytelnianie
Hosty: prod `https://api-shipx-pl.easypack24.net`, sandbox `https://sandbox-api-shipx-pl.easypack24.net`. Segment wersji `v1`. Uwierzytelnianie: `Authorization: Bearer <token>` (token organizacji z `SecretStore`, klucz `inpost:shipx:token`), nigdy w kodzie ani nagraniu.

- `POST /v1/organizations/{organizationId}/shipments` - utworzenie przesyłki (zapis, bez serwerowej idempotencji).
- `GET /v1/shipments/{id}` - odczyt przesyłki (numery listów nadawane asynchronicznie).
- `GET /v1/shipments/{id}/label?format=Zpl|Pdf&type=A6` - etykieta.
- `GET /v1/tracking/{trackingNumber}` - historia zdarzeń listu.
- `POST /v1/organizations/{organizationId}/dispatch_orders` - zlecenie odbioru.
- `GET /v1/dispatch_orders/{id}` - status zlecenia odbioru.

## Limity i kody błędów (mapowanie przez mapHttpError)
429 z `Retry-After` i 5xx przez `withRetry`/`mapHttpError`. Zapis (POST) powtarzany tylko przy 429 (zadanie odrzucone, brak skutku), nie przy 5xx; odczyt (GET) idempotentny, powtarzany. 401 -> UNAUTHENTICATED, 422 -> VALIDATION_FAILED, bez treści odpowiedzi w komunikacie.

## Idempotencja
`createShipment` i `requestPickup` trzymają klucz `idempotencyKey` w `IdempotencyStore` (produkcyjnie tabela w Postgresie przez Z1, domyślnie pamięć procesu). "Dwa razy to samo = jeden POST" (test). Tryb draft zapisuje payload w `drafts` bez żadnego żądania do sieci; ponowne wywołanie tym samym kluczem zwraca `reused: true`.

## Nieufna treść
Tresc z odpowiedzi sledzenia (`origin_status`, `agency`) to dane zewnatrz: `sanitizeExternalText` usuwa znaki sterujace, ogranicza dlugosc (do 200 znakow), nigdy nie trafia do promptu bez guardrails. Dane osobowe (adresy) zostaja w serwisie zrodlowym, do payloadu dochodzi tylko `PartyResolver`.

## Mapowanie na port ACOS
`InpostShipxConnector implements CarrierPort` (`createShipment`, `getLabel`, `track`, `requestPickup`, `getStatus`). Wspolny kontrakt `runCarrierContract` (Z0c) uruchomiony na kliencie HTTP z atrapa serwera ShipX. `ShipmentRequest` niesie tylko opaque referencje adresow i wagi; adresy rozwiazuje `PartyResolver`.

## Fixture'y
Syntetyczne w ksztaltach odpowiedzi ShipX z dokumentacji (hosty i lista statusow z URL w tabeli powyzej, odczyt 2026-12-12). Brak kont testowych; nic nie wyslano do realnej uslugi.

## Uwagi dla Z1
Wpis w `compose.ts` za flaga `ACOS_CARRIER_INPOST_ENABLED`. Zaleznosci w `package.json`: `@acos/connector-sdk`, `@acos/contracts`, `@acos/connector-carrier` (wszystkie workspace). Import kontraktu przez `@acos/connector-carrier/contract`. Niezweryfikowane na zywo: aktualne adresy endpointow i format etykiety (PDF vs ZPL - `labelFormat`), lista statusow moge sie rosnac.

## Wynik
- Pakiet `packages/connectors/carrier-inpost` (port `InpostShipxConnector`, klient, atrapa `FakeShipx`, manifest, wspolny kontrakt `runCarrierContract`).
- 21 testow: `~/scripts/test-lock.sh pnpm exec vitest run packages/connectors/carrier-inpost` -> PASS; `pnpm --filter @acos/connector-carrier-inpost build` -> PASS.
- Niezweryfikowany na zywo; lista statusow ShipX pobrana i potwierdzona (HTTP 200, 2026-12-12).
