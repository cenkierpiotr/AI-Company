# ADR-0047: Konektor marketplace (Allegro, Shopify)

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: ADR-0046 (sklepy open source), `docs/connectors/shop-market.md`, `processes/order-to-cash.yaml`, plan (dokument roboczy, poza tym repozytorium) (K19)

## Kontekst

Procesy `order-to-cash` i `logistics-fulfilment` wymagają wejścia zamówień z marketplace'ów (Allegro, Shopify) i wyjścia statusów realizacji oraz stanów ofert/magazynu. Plan przydziela K19 pakiet `packages/connectors/shop-market`, flagę `ACOS_SHOP_MARKET_ENABLED` i ten ADR. Brak kont testowych: wyłącznie dokumentacja publiczna (developer.allegro.pl, shopify.dev), brak wywołań na żywo.

## Decyzja

1. Jeden pakiet `packages/connectors/shop-market` z portem `MarketPort` (strukturalnie zgodnym z `ShopPort` z K18; unifikacja portu należy do Z1, żeby nie modyfikować wspólnego pliku w zadaniu K19).
2. Klienci oparci o wstrzyknięty `HttpTransport` z SDK (`call` + `mapHttpError` + `withRetry`), sekrety w `SecretStore`, tryb domyślny `draft`; `execute` tylko przez `assertMode` z bramką `executeAllowed` i `decisionRef` (akcje wychodzące draft-only do decyzji człowieka).
3. Allegro REST: zamówienia jako zasób `checkout-forms` (`GET /order/checkout-forms`, filtry `lineItems.boughtAt.gte`, paginacja limit/offset), zmiana statusu przez `PUT /order/checkout-forms/{id}/fulfillment?checkoutForm.revision={revision}` (odczyt revision przed zapisem; 409 przy niezgodnej), stan oferty przez `PUT /sale/offer-quantity-change-commands/{commandId}` z `changeType: FIXED` i deterministycznym commandId z klucza idempotencji. Nagłówki wersji `application/vnd.allegro.public.v1+json` (Accept i Content-Type).
4. Shopify Admin REST: wersja kwartalna przypięta (`2026-01`, nagłówek `x-acos-api-version`), `X-Shopify-Access-Token`; IN `orders.json`, OUT fulfillment (`POST orders/{id}/fulfillments.json`, wymagane `location_id`) i stany `inventory_levels` (wartość bezwzględna). Zmiana statusu REST ograniczona do `completed` (fulfillment); pozostałe przejścia odrzucone z VALIDATION_FAILED.
5. Idempotencja: magazyn `IdempotencyStore` dla wszystkich zapisów (`duplicate` przy powtórzeniu); wartości bezwzględne + odczyt stanu przed zapisem (`noop`); retry tylko dla GET/PUT/DELETE, POST fulfillment nie jest powtarzany.
6. Treść przychodząca oznaczona `taint: 'untrusted'`, wolny tekst czyszczony przez `sanitizeExternalText` (znaki sterujące, limit długości), `messageToSeller` nie przenoszone; `evt.order.received` budowane przez `orderReceivedEvent` ze stabilnym eventId.
7. Zależności tylko workspace (`@acos/connector-sdk`, `@acos/contracts`, `zod` w package.json); żadnych bibliotek zewnętrznych wymagających instalacji poza Z1.

## Odrzucone alternatywy

- `GET /order/checkout-forms` + `GET /order/events` jako jedyne wejście: monitoring zdarzeń tylko {|1|} zdarzeń z ostatnich 60 dni i wymaga checkpointu - zostaje jako przyszła optymalizacja, polling `listOrders(since)` jest prostszy i zgodny z portem.
- Allegro `PATCH /sale/product-offers/{offerId}` wprost: SDK `HttpRequest` dopuszcza tylko GET/POST/PUT/DELETE (Z0), a PUT z commandId oferuje serwerową idempotencję zadania; PATCH pozostaje opcją po ewentualnym rozszerzeniu SDK.
- Shopify GraphQL zamiast REST: REST jest oznaczony legacy dla nowych aplikacji publicznych, ale dla aplikacji własnych pozostaje wspierany i jest prostszy w testach kontraktowych; migracja na GraphQL (`inventoryItems`, kursorowe `orders`) to decyzja na etapie weryfikacji na żywo.
- Rozszerzenie wspólnego `ShopPort` z K18 zamiast osobnych typów: wymagałoby modyfikacji pliku cudzego zadania (K18 ma własny `types.ts`); unifikacja w Z1.

## Konsekwencje i ryzyka

- Brak testu na żywo: ścieżki, pola i statusy pochodzą z dokumentacji z 2026-12-12; oznaczone "do weryfikacji" w `docs/connectors/shop-market.md` (kwartalna wersja Shopify, paginacja kursorowa, mapowanie SKU -> offerId/inventoryItemId).
- Wysokie ryzyko płynności API: Shopify wersjonuje kwartalnie (REST oznaczone legacy), Allegro rozwija zasoby - stała `API_VERSION`/`SHOPIFY_API_VERSION` + test pilnujący nagłówka wersji ułatwiają podbicie.
- Odnowienie tokenu OAuth2 (refresh) poza zakresem konektora: token czytany z SecretStore przed każdym żądaniem; podpięcie `OAuth2Client` z Z0 przez warstwę delegującą SecretStore - do decyzji Z1.
- Mapowanie SKU na id oferty (Allegro) i inventory item (Shopify) wymaga konfiguracji użytkownika (`resolveOfferId` / resolver inventory), bo marketplace'y identyfikują pozycje po własnych id, nie po SKU.
- Magazyn idempotencji w pamięci: restart procesu czyści go, ale zapisy bezwzględne i sprawdzenie stanu przed zmianą ograniczają ryzyko dubla; produkcja podpiąć trwały magazyn (Postgres, Z1).
- POST fulfillment nie jest powtarzany przy 5xx (brak serwerowej idempotencji): ewentualny timeout pozostawia nieznaną pozycję, do rozstrzygnięcia ręcznie po `getOrder` (status fulfilled) - świadomy trade-off przed duplikatem wysyłki.
