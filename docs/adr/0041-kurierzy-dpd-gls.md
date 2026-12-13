# ADR-0041: Kurierzy DPD i GLS (carrier-dpd-gls)

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: ADR-0012 (wspólny transport), Z0c (CarrierPort)

## Kontekst

Procesy order-to-cash i logistics-fulfilment potrzebują tworzenia przesyłki, etykiety i śledzenia u DPD oraz GLS. Istniejący `CarrierPort` (Z0c) już niesie `createShipment`/`getLabel`/`track`; brakuje implementacji dla tych dwóch przewoźników. DPD i GLS mają różne interfejsy (SOAP vs REST), więc jeden pakiet zawiera dwa adaptory.

## Decyzja

1. Jeden pakiet `carrier-dpd-gls` z dwoma konektorami: `DpdConnector` (SOAP) i `GlsConnector` (REST ShipIT), oba implementują `CarrierPort` i `Connector`.
2. DPD: webservice SOAP `DPDPackageObjServices` (generatePackagesNumbersV9, generateSpedLabelsV4) + `DPDInfoServicesObjEvents` (getEventsForWaybillV1). Autoryzacja przez `authDataV1` z `SecretStore`; wersja operacji przypięta w stałej.
3. GLS: REST ShipIT v5.2.5 (POST /backend/rs/shipments, /reprintparcel, /tracking/parceldetails), Basic Auth, `application/glsVersion1+json`. Etykieta ZPL (sklejona dla wielu paczek), PDF tylko dla przesyłki jednopaczkowej.
4. Odczyty powtarzane przy 429/5xx/timeout; zapis (createShipment) powtarzany tylko po 429 (brak serwerowej idempotencji), aby uniknąć dublowania listów.
5. Domyślnie tryb `draft` bez sieci; `execute` przez `assertMode` i bramkę `ACOS_CARRIER_DPDGLS_ENABLED=1`.
6. `requestPickup` rejestrowane lokalnie (idempotentnie) bez wywołania realnego przewoźnika; faktyczny odbiór wymaga danych konta i decyzji człowieka (poza zakresem portu).

## Alternatywy

- Osobne pakiety per przewoźnik: odrzucone, bo oba korzystają z jednego `CarrierPort` i wspólnego `guardedCall`/`IdempotencyStore`; jeden pakiet zmniejsza duplikaty.
- DPD SDK .NET: wymaga hostingu .NET, poza stackiem TypeScript.

## Ryzyka

- Brak testu na żywo; kształt API i kody statusów z dokumentacji (kody businessCode DPD wymagają weryfikacji w sandboxie, domyślnie `in_transit`).
- Domyślny magazyn idempotencji w pamięci; produkcyjnie w Postgresie (Z1).
- DPD bywa zwraca SOAP Fault z HTTP 200: wykrywany regułą, ale pełny katalog statusów wymaga sandboxu.
