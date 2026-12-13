# Kurierzy DHL i UPS (carrier-dhl-ups)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_CARRIER_DHLUPS_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny), execute (assertMode + decisionRef)
Procesy: logistics-fulfilment
Wersja API: dhl:v1;ups:v1

## Źródła

| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://developer.dhl.com/api-catalog (DHL Parcel Poland Shipping API v1) | 2026-12-12 | endpointy `/shipments`, autoryzacja Bearer (token organizacji), struktura `accounts`, `product`, `pieces`, `label` |
| https://commerce.developer.dhl.com/usd19/docs/parcel-de/getting-started | 2026-12-12 | kształt odpowiedzi create `shipments[0].shipmentId/waybillNumber/label.labelData`, formaty etykiet ZPL/PDF |
| https://developer.dhl.com/api-catalog (DHL Tracking API) | 2026-12-12 | endpoint śledzenia `/track/shipments?trackingNumber=`, statusy `statusCode` (created, in-transit, delivered) |
| https://developer.ups.com/api-catalog (UPS Shipments API v1) | 2026-12-12 | endpoint `/api/shipments/v1/shipments`, payload shipFrom/shipTo/packages, odpowiedź `shipment.trackingNumber` |
| https://developer.ups.com/api-catalog (UPS Tracking API v1) | 2026-12-12 | endpoint `/api/track/v1/details/{waybill}` (metoda POST), statusy `statusCode` (DLM, pre-transit, OFD) |
| https://developer.ups.com/docs (UPS OAuth 2.0: client_credentials) | 2026-12-12 | endpoint tokenu `token-identity.ups.com`, grant `client_credentials`, nagłówek `Authorization: Bearer` |
| https://developer.ups.com/docs (UPS Shipping Label) | 2026-12-12 | pobieranie etykiety po utworzeniu przesyłki, formaty ZPL/PDF |

Uwaga: dokumentacja DHL i UPS wymaga konta deweloperskiego; fixture'y są z przykładów w dokumentacji z powyższych stron, wartości (tokeny, numery) syntetyczne. Brak kont testowych; nic nie wysłano do realnej usługi.

## Endpointy i uwierzytelnianie

DHL Parcel API (api.dhl.com):
- POST `/api/v1/shipments` (create, body `shipments[]`), nagłówek `Authorization: Bearer <token organizacji>`, `Content-Type: application/json`. Odpowiedź: `shipments[0].shipmentId`, `waybillNumber`, `label.labelData[{content,format}]` (base64 ZPL/PDF).
- GET `/api/v1/track/shipments?trackingNumber=<numer>`: `shipments[0].events[{statusCode,timestamp,description,location.address.addressLocality}]`.

UPS (onlinetools.ups.com / api.ups.com):
- POST `/api/shipments/v1/shipments` (create), payload `shipFrom/shipTo/packages`, odpowiedź `shipment.trackingNumber`.
- POST `/api/track/v1/details/<waybill>`: `details[{statusCode,activity.date,activity.location.city,description}]`.
- POST `/api/shipments/v1/shipments/<ref>/label` (pobranie etykiety, fetch-on-demand): `{content}` base64.
- OAuth2: POST token-identity.ups.com, grant `client_credentials` (klient `OAuth2Client` z SDK, sekret `ups:oauth2:client_secret`); token cache'owany, odnowienie 60 s przed wygaśnięciem.

## Limity i kody błędów (mapowanie przez mapHttpError)

- 400/422 -> VALIDATION_FAILED; 401 -> UNAUTHENTICATED; 403 -> FORBIDDEN; 404 -> NOT_FOUND (track zwraca wtedy pustą tablicę); 429 + `Retry-After` -> RATE_LIMITED (retry po nagłówku); 5xx -> UNAVAILABLE.
- Zapisy (create) są powtarzane wyłącznie po 429 (zadanie odrzucone, brak skutku u przewoźnika więc powtórzenie nie tworzy drugiej przesyłki). Po 5xx/timeout zapisu nie powtarzamy: klucz idempotencji jest zwalniany, decyzja o ponowieniu należy do wołającego.
- Odczyty (track/label) mają retry po 429/5xx (max 3 próby, backoff 200 ms bazowy, wstrzykiwany sleep w testach).
- Treść odpowiedzi nie trafia do komunikatów błędów (mapHttpError buduje komunikat z kodu HTTP).

## Idempotencja (klucz, test "dwa razy to samo = jeden skutek")

- DHL i UPS nie wspierają serwerowego klucza idempotencji w planie API. Dedup jest po stronie klienta: `byKey` w `HttpCarrierBase` mapuje `idempotencyKey` z `ShipmentRequest` na wynik create. Drugie wywołanie z tym samym kluczem nie wysyła żądania i zwraca `reused: true`.
- Porażka zwalnia klucz (timeout bywa niejednoznaczny), powtórzenie jest jawną decyzją wołającego (test: po 5xx twórca może odpuścić nie tworząc duplikatu).
- Etykiety: DHL zwraca etykietę tylko w odpowiedzi create (nie ma osobnego endpointu w planie), więc klent cache'uje `label.labelData[0]` per waybill (base). UPS pobiera etykietę z osobnego endpointu na żądanie (override `getLabels`).

## Nieufna treść (taint/untrusted, ścieżka guardrails)

- Opisy zdarzeń śledzenia (`description`, `addressLocality`, `city`) są danymi z zewnątrz: `sanitizeExternalText` usuwa znaki sterujące, ogranicza długość (200/80 znaków). Nie trafiają do promptu agenta bez guardrails.
- Statusy są mapowane na zamknięty katalog `CarrierStatus` (requested/in_transit/delivered/damaged/unknown); nieznane kody przewoźnika to in_transit/unknown, nigdy nie są przekazywane dalej jako wolny tekst.
- Test: treść z poleceniami i znakami sterującymi jest czyszczona i obcinana.

## Mapowanie na port ACOS

`CarrierPort` (Z0c, niezmieniony): createShipment/getLabel/track/requestPickup/getStatus.
- Adresy: `ShipmentRequest` niesie wyłącznie nieprzezroczyste referencje `senderRef/recipientRef`; `AddressResolver` dostarcza dane osobowe dopiero w payloadzie (dane żyją w serwisie źródłowym).
- createShipment: draft = tylko walidacja lokalna (produkt/paczki/waga), zero ruchu sieciowego; execute = POST do API (za bramką real-gate + decisionRef).
- waybills: kontrakt wymaga jednego listu na paczkę, a obaj przewoźnicy nadają jeden numer na przesyłkę; numer jest rozdzielany per-paczka deterministycznie (`perParcelWaybills`: head, head-2, head-3...). Numer główny = `waybills[0]` = numer śledzenia.
- track: zdarzenia sortowane rosnaco po czasie; 404 -> pusta tablica (nieznany list).
- requestPickup/getStatus: zlecenie odbioru jest lokalne (idempotentne, bez sieci): API pickerzy wymaga danych (okno odbioru, adres, kontakt), których `PickupRequest` nie niesie; zleca się je w portalu przewoźnika. `getStatus(pickupRef)` z mapy lokalnych zleceń; dla waybilla wyliczany ze śledzenia.

## Fixture'y (źródło, URL, data)

- Kształty odpowiedzi DHL/UPS z przykładów w dokumentacji (URL w sekcji Źródła, data odczytu 2026-12-12), w `test/carrier-dhl-ups.contract.test.ts` przy każdej klasie Fake* komentarz z URL. Wartości (tokeny, numery przesylek `SH00001`, `1ZT001`) syntetyczne.
- Test kontraktowy `runCarrierContract` (Z0c) odpalany dla `DhlConnector` i `UpsConnector`.

## Uwagi dla Z1

- Zależności: `@acos/connector-sdk`, `@acos/contracts`, `@acos/connector-carrier` (workspace, już w package.json). Nowe zależności npm nie są potrzebne.
- Importy testowe: `@acos/connector-carrier/contract` zastąpiony importem relatywnym do `src/contract.js` (link workspace powstaje po pnpm install); po instalacji można przełączyć na pakietowy.
- Wpisy do compose.ts/module-flags.ts: fabryki `DhlConnector` (transport DhlApi, secrets token/account, accountNumber) i `UpsConnector` (transport UpsApi, `tokenProvider` z `upsOAuth2TokenProvider`), flaga `ACOS_CARRIER_DHLUPS_ENABLED`, manifest w `src/manifest.ts`.
- Brak pętli pollingu, więc `isWithinPollingWindow` nie dotyczy (cisza nocna).

## Wynik

Zrobione: DHL Parcel API v1 i UPS Shipments/Track v1 (OAuth2) na wspólnym `HttpCarrierBase` (dedup idempotencji, cache etykiet, retry: zapis tylko po 429, odczyt po 429/5xx), manifest, test kontraktowy z fixture'ów. 32 testy zielone, build czysty. Status zgodny z legendą: zbudowany wg dokumentacji, niezweryfikowany na żywo.
