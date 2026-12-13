# carrier-dpd-gls

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_CARRIER_DPDGLS_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny), execute (assertMode + decisionRef)
Procesy: logistics-fulfilment
Wersja API: DPD generatePackagesNumbersV9; GLS ShipIT 5.2.5

Szablon sekcji: docs/connectors/README.md. Źródła: docs/connectors/ZRODLA.md.

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://dpdservices.dpd.com.pl/DPDPackageObjServicesService/DPDPackageObjServices?wsdl | 2026-12-12 | operacje generatePackagesNumbersV9, generateSpedLabelsV4, strukturę zapytań i odpowiedzi SOAP |
| https://dpdinfoservices.dpd.com.pl/DPDInfoServicesObjEventsService/DPDInfoServicesObjEvents?wsdl | 2026-12-12 | operacja getEventsForWaybillV1, format zdarzeń śledzenia (businessCode, eventTime) |
| https://shipit.gls-group.eu/documentation/webservices/5_2_5/WS-REST-API/index.html | 2026-12-12 | REST ShipIT: endpointy shipments, reprintparcel, tracking/parceldetails, typy medii |
| https://shipit.gls-group.eu/documentation/webservices/5_2_5/WS-REST-API/rest_shipment_processing.html | 2026-12-12 | kształt żądania/odpowiedzi utworzenia przesyłki, TrackID |

## Endpointy i uwierzytelnianie
- DPD: SOAP `dpdservices.dpd.com.pl` (tworzenie i etykiety), `dpdinfoservices.dpd.com.pl` (śledzenie). Autoryzacja w ciele SOAP przez `authDataV1` (login, masterFid, password) z `SecretStore`. Instalacja demo używa innych hostów.
- GLS: REST ShipIT `shipit.gls-group.eu`, Basic Auth w nagłówku `authorization`, `Accept`/`Content-Type: application/glsVersion1+json`, contactId w payloadzie.

## Limity i kody błędów (mapowanie przez mapHttpError)
- Odczyty (etykieta, śledzenie) powtarzane przy 429/5xx/timeout; zapis (createShipment) powtarzany tylko po 429 (brak serwerowej idempotencji, więc bez powtórek po 5xx, aby uniknąć dublowania).
- DPD bywa zwraca SOAP Fault z HTTP 200: wykrywany i mapowany. Błąd uwierzytelnienia (Fault, HTTP 500) mapowany na 401/UNAUTHENTICATED.
- GLS: 401 -> UNAUTHENTICATED, 400 -> VALIDATION_FAILED; śledzenie nieznanego numeru (400 z nagłówkiem error=INVALID_SHIPMENT_ID) traktowane jako 404 i zwraca puste zdarzenia.

## Idempotencja (klucz, test "dwa razy to samo = jeden skutek")
- `createShipment`: klucz `idempotencyKey` przechowywany w `IdempotencyStore` (domyślnie `InMemoryIdempotencyStore`, produkcyjnie tabela w Postgresie przez Z1); drugie wywołanie z tym samym kluczem zwraca istniejące paczkę i listy bez wywołania sieci.
- Tryb draft: zapis w mapie procesu (`drafts`), zero ruchu sieciowego, ponowne wywołanie zwraca `reused`.
- `requestPickup`: zlecenie rejestrowane lokalnie (idempotentnie po kluczu), bez wywołania realnego przewoźnika.

## Nieufna treść (taint/untrusted, ścieżka guardrails)
- Opis i lokalizacja zdarzeń śledzenia przechodzą przez `sanitizeExternalText` (znaki sterujące usuwane, długość ograniczona), nigdy nie trafiają do promptu bez guardrails.
- Sekrety wyłącznie przez `SecretStore`, nigdy w ciele żądania poza autoryzacją; nagranie (`RecordingTransport`) nie zawiera hasła ani nagłówka `authorization`.

## Mapowanie na port ACOS
- `DpdConnector` i `GlsConnector` implementują `Connector` i `CarrierPort` (requestPickup/getStatus/createShipment/getLabel/track) z `packages/connectors/carrier` (Z0c).
- Wspólny test kontraktowy `runCarrierContract` z `packages/connectors/carrier/src/contract.ts` (import relatywny w teście do czasu linku workspace przez Z1).
- Etykiety: DPD ZPL/PDF (generateSpedLabelsV4), GLS ZPL sklejony dla wielu paczek, PDF tylko dla przesyłki jednopaczkowej.

## Fixture'y (źródło, URL, data)
- Testy używają stateful atrap transportu (FakeDpd SOAP, FakeGls REST) nałożonych na kształty z dokumentacji odczyt 2026-12-12; wartości (numery, id, hasła) syntetyczne, nic nie wysłano do realnej usługi.

## Uwagi dla Z1
- Test importuje `runCarrierContract` relatywnie (`../../carrier/src/contract.js`), bo link workspace `@acos/connector-carrier/contract` powstaje po `pnpm install`; Z1 ustawia link i może zmienić import na `@acos/connector-carrier/contract`.
- Do compose.ts/module-flags.ts dodać flagę `ACOS_CARRIER_DPDGLS_ENABLED` i rejestrację dwóch konektorów (carrier-dpd, carrier-gls).
- Produkcyjnie `IdempotencyStore` w Postgresie (domyślnie `InMemoryIdempotencyStore`).

## Wynik
- Zbudowano dwa konektory DPD (SOAP) i GLS (REST ShipIT) wg dokumentacji; S1-S6 zakończone.
- 38 testów kontraktowych PASS (wspólny kontrakt Z0c + DPD + GLS + manifest).
- Status: zbudowany wg dokumentacji, niezweryfikowany na żywo (brak kont testowych).
