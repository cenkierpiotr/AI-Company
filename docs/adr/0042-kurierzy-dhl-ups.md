# ADR-0042: Kurierzy DHL i UPS (konektor carrier-dhl-ups)

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: ADR-0040 (InPost), ADR-0041 (DPD i GLS), plan fali 1 K14

## Kontekst

Proces `logistics-fulfilment` potrzebuje wyjścia do kurierów globalnych: utworzenia przesyłki, etykiety i śledzenia. `CarrierPort` (createShipment/getLabel/track/requestPickup) powstał w Z0c; zadanie K14 implementuje go dla DHL Parcel Poland API i UPS REST.

## Decyzja

1. Jeden pakiet `carrier-dhl-ups` ze wspólną bazą `HttpCarrierBase` w `src/base.ts`: deduplikacja po `idempotencyKey` po stronie klienta, cache etykiet z odpowiedzi create, mapowanie błędów przez `mapHttpError`, retry zależny od rodzaju operacji.
2. Retry: zapisy (create) powtarzane wyłącznie po 429 (zadanie odrzucone, brak skutku u przewoźnika); po 5xx/timeout zapisu nie powtarzamy, klucz idempotencji jest zwalniany i ponowienie jest jawną decyzją wołającego (ochrona przed duplikatem przesyłki). Odczyty (track, etykieta) powtarzane po 429/5xx.
3. Autoryzacja: DHL - Bearer token organizacji z SecretStore (`dhl:parcel:token`); UPS - OAuth2 client_credentials przez `OAuth2Client` z SDK (`ups:oauth2:client_secret`), token cache'owany i odnawiany 60 s przed wygaśnięciem; w testach wstrzykiwany `tokenProvider`.
4. Etykiety: DHL zwraca etykietę tylko w odpowiedzi create (base cache'uje per waybill); UPS ma osobny endpoint, więc `getLabels` jest nadpisany (fetch-on-demand). Format ZPL domyślnie (tekst, bezpieczny dla transportu tekstowego), PDF opcjonalnie (wymaga transportu binarnego).
5. Numer listu na paczkę: obaj przewoźnicy nadają jeden numer na przesyłkę, a kontrakt portu wymaga listu na paczkę; `perParcelWaybills` rozbija numer deterministycznie (główny, główny-2, ...), główny numer służy do śledzenia.
6. Zlecenie odbioru (`requestPickup`) jest lokalne i idempotentne, bez ruchu sieciowego: API kurierów wymaga danych (okno odbioru, kontakt), których `PickupRequest` nie niesie; zleca się je w portalu przewoźnika.
7. Draft domyślnie: zero ruchu sieciowego (lokalna walidacja produktów i paczek); execute wymaga bramki `assertMode` i `decisionRef`; flaga `ACOS_CARRIER_DHLUPS_ENABLED=1` włącza.
8. Adresy jako nieprzezroczyste referencje (`AddressResolver`): dane osobowe żyją w serwisie źródłowym, do payloadu trafiają dopiero przy utworzeniu przesyłki.

## Alternatywy

- Osobne pakiety carrier-dhl i carrier-ups: odrzucone, tabela zadań przydziela jeden katalog K14 i logika retry/dedup jest wspólna.
- Serwerowy klucz idempotencji: plany API DHL/UPS go nie wspierają, więc dedup musi być kliencki.
- Zapisy z pełnym retry po 5xx: ryzyko duplikatu przesyłki (dostawca mógł przyjąć żądanie), niezgodne z Review Focus planu.

## Ryzyka

- Brak testu na żywo; kształty payloadów i odpowiedzi wzięte z dokumentacji (odczyt 2026-12-12), mogą się różnić od rzeczywistego działania konkretnego konta umownego (np. nazwy pól odpowiedzi DHL różnią się między Portalami).
- Mapowanie statusów śledzenia na `CarrierStatus` jest przybliżone; pełna lista kodów wymaga weryfikacji na koncie testowym.
- Dedup idempotencji jest w pamięci procesu; po restarcie procesu ponowne create z tym samym kluczem utworzy nową przesyłkę (do rozwiązania w Z1: tabelka idempotencji w Postgresie).
- UPS token URL i produkty mogą wymagać dostosowania po otwarciu konta (zapisane jako stałe z linkiem do dokumentacji).
