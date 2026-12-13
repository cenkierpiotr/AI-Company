# Marketplace: Allegro i Shopify (shop-market)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: both (IN: zamówienia; OUT: status zamówienia, stan oferty/inwentarza)
Flaga: ACOS_SHOP_MARKET_ENABLED (włącza tylko `1`)
Tryby: read (IN), draft (domyślny OUT), execute (assertMode + decisionRef + bramka)
Procesy: order-to-cash, logistics-fulfilment
Wersja API: Allegro `application/vnd.allegro.public.v1+json`; Shopify Admin REST `2026-01` (kwartalne wersjonowanie, przypięta)

## Źródła
| URL | Data odczytu | Co z niej wzięto |
|---|---|---|
| https://developer.allegro.pl/tutorials/jak-obslugiwac-zamowienia-GRaj0qyvwtR | 2026-12-12 (WebFetch, pełny tekst 127 kB) | Zamówienia nie są pod `/order/orders`, lecz pod `/order/checkout-forms`; parametry `limit` (1-100), `offset` (razem ≤ 10 000), filtry `lineItems.boughtAt.gte/lte`, `status` (BOUGHT, FILLED_IN, READY_FOR_PROCESSING, CANCELLED), `marketplace.id`; pola odpowiedzi: `id`, `status`, `fulfillment.status` (NEW, PROCESSING, SENT), `buyer.email`, `lineItems[].offer.id/name/external.id`, `quantity`, `price.amount/currency`, `summary.totalToPay.amount/currency`, `boughtAt`, `updatedAt`, `revision`; `PUT /order/checkout-forms/{id}/fulfillment?checkoutForm.revision=...` z body `{"status":"SENT"}` przy niezgodnej revision 409 CONFLICT; monitorowanie przez `GET /order/events` (zalecane, 60 dni) i `GET /order/event-stats`; `boughtAt` (nie `createdAt`) |
| https://developer.allegro.pl/tutorials/jak-zarzadzac-ofertami-7GzB2L37ase | 2026-12-12 (WebFetch, 251 kB, pierwsze 100 000 znaków) | `PATCH /sale/product-offers/{offerId}` body `{"stock":{"available":n,"unit":"UNIT"}}` (wartość bezwzględna); `PUT /sale/offer-quantity-change-commands/{commandId}` (commandId = UUID generowany przez klienta) body `{"modification":{"changeType":"FIXED","value":n},"offerCriteria":[{"type":"CONTAINS_OFFERS","offers":[{"id":"..."}]}]}`; status komendy `GET .../offer-quantity-change-commands/{commandId}` z `taskCount` (total/success/failed) i `.../tasks`; `GET /sale/product-offers/{offerId}` z pola `id`, `name`, `stock.available`, `sellingMode` |
| https://developer.allegro.pl/tutorials/uwierzytelnianie-i-autoryzacja-zlq9e75GdIR | 2026-12-12 (WebFetch) | OAuth2: authorize `https://allegro.pl/auth/oauth/authorize`, token `https://allegro.pl/auth/oauth/token`, device flow `/auth/oauth/device`; `grant_type=authorization_code` (Basic auth lub PKCE), device code z `user_code`/`device_code`/`interval`; `access_token` ważny ~12 h (expires_in 43199), refresh token jednorazowy; `Authorization: Bearer {token}`; `Accept: application/vnd.allegro.public.v1+json` na wywołaniach zasobów; 429 przy nadmiernym generowaniu tokenów (wymóg ponownego użycia tokenu do wygaśnięcia) |
| https://shopify.dev/docs/api/admin-rest/latest/resources/order | 2026-12-12 (WebFetch; strona oznaczona api_version 2026-10) | REST Admin: `GET /admin/api/{version}/orders.json?status=any&limit=...&created_at_min=...` (limit ≤ 250, kursor `page_info` w nagłówku `Link`); `GET /admin/api/{version}/orders/{id}.json` (zwinięte w `{order:...}`); pola `id`, `order_number`, `financial_status` (pending, authorized, partially_paid, paid, partially_refunded, refunded, voided), `fulfillment_status` (fulfilled, partial, restocked, null), `created_at`, `total_price` (string), `currency`, `email`, `line_items[].sku/quantity/price`; REST jest legacy od 2024-10-01, nowe aplikacje publiczne muszą używać GraphQL od 2025-04-01; tylko ostatnie 60 dni zamówień bez scope `read_all_orders`; nagłówek `X-Shopify-Access-Token` |
| https://shopify.dev/docs/api/admin-graphql/latest | 2026-12-12 (WebFetch) | Aktualna wersja w dokumentacji: 2026-10; endpoint `/admin/api/{version}/graphql.json`; limity punktowe (cost points); GraphQL zalecany dla nowych integracji |

Uwaga rzetelności: dokładna lista dozwolonych wartości `fulfillment.status` Allegro (NEW, PROCESSING, READY_FOR_SHIPMENT, SENT, PICKED_UP, RETURNED) oraz kwartalna wersja Shopify do przypięcia (`2026-01` wg convenji; dokumentacja pokazuje `latest`/`2026-10`) wymagają potwierdzenia przy pierwszym teście na żywo. Endpoint `POST /admin/api/{version}/orders/{id}/fulfillments.json` i `PUT /admin/api/{version}/inventory_levels/{id}.json` zbudowano z ogólnej struktury REST Admin (do weryfikacji na żywo).

## Endpointy i uwierzytelnianie
**Allegro** (host `https://api.allegro.pl`, nagłówki `Authorization: Bearer <token>` z SecretStore, `Accept`/`Content-Type: application/vnd.allegro.public.v1+json`):
- `GET /order/checkout-forms?limit=100&offset=N&lineItems.boughtAt.gte=<ISO>` - lista zamówień (IN). Paginacja do łącznego limitu 10 000 pozycji.
- `GET /order/checkout-forms/{id}` - pojedyncze zamówienie (IN).
- `PUT /order/checkout-forms/{id}/fulfillment?checkoutForm.revision=<rev>` - zmiana statusu realizacji (OUT), body `{"status":"NEW"|"PROCESSING"|"SENT"}`; przed zapisem odczyt bieżącego stanu (ten sam status = noop); niezgodna revision = 409.
- `PUT /sale/offer-quantity-change-commands/{commandId}` - zmiana stanu oferty (OUT), commandId = deterministyczny UUID z klucza idempotencji, body `{"modification":{"changeType":"FIXED","value":n},"offerCriteria":[...]}` (wartość bezwzględna).
- Uwaga: SDK transportu nie obsługuje metody PATCH, więc zamiast pojedynczego `PATCH /sale/product-offers/{offerId}` użyto komendy PUT. Mapowanie-binding SKU → offerId dostarcza `resolveOfferId` w konfiguracji.

**Shopify** (host `https://{shop}.myshopify.com`, nagłówek `X-Shopify-Access-Token`, ścieżka z przypiętą wersją kwartalną):
- `GET /admin/api/{ver}/orders.json?since=<ISO>&limit=250&status=any` - lista zamówień (IN).
- `GET /admin/api/{ver}/orders/{id}.json` - pojedyncze zamówienie (IN, odpowiedź zwinięta w `{order:...}`).
- `POST /admin/api/{ver}/orders/{id}/fulfillments.json` - fulfillment (OUT, tylko status `completed`), body `{"fulfillment":{"location_id":...,"notify_customer":false}}`.
- `GET /admin/api/{ver}/inventory_levels.json?sku=` + `PUT /admin/api/{ver}/inventory_levels/{id}.json` - stan magazynowy (OUT, wartość bezwzględna `{"quantity":n}`).

## Limity i kody błędów (mapowanie przez mapHttpError)
Allegro: 429 Too Many Requests (szczególnie na generowanie tokenów; tego samego tokenu używać do wygaśnięcia), 5xx i timeouty przez `withRetry` (GET/PUT/DELETE); treść błędu dostawcy nie trafia do komunikatu. Shopify: limit 2 wywołania/s (rest), 429 z `Retry-After` (REST wymaga zwolnienia), 403 przy przekroczeniu; 401 przy nieprawidłowym tokenie. W obu: 400/422 VALIDATION_FAILED, 401 UNAUTHENTICATED, 403 FORBIDDEN, 404 NOT_FOUND, 429 RATE_LIMITED, 5xx UNAVAILABLE.

## Idempotencja
Zapisy: klucz `idempotencyKey` w `IdempotencyStore` (domyślnie pamięć procesu, produkcyjnie Postgres przez Z1). "Dwa razy to samo = jeden skutek". Dodatkowo:
- Allegro status: odczyt bieżącego stanu przed PUT (równy = noop, brak zapisu); PUT z wariantem `revision` (optymistyczna kontrola wersji),
- Allegro stan: commandId deterministyczny z klucza idempotencji + `changeType: FIXED` (wartość bezwzględna),
- Shopify stan: wartość bezwzględna `quantity` + noop przy braku zmiany,
- Shopify fulfillment: idempotencja przez magazyn kluczy (drugi POST zgodny z tym samym kluczem odrzucany jako duplicate).

## Nieufna treść
Cała treść z odpowiedzi (nazwy ofert, e-maile kupujących, messageToSeller Allegro) to dane z zewnątrz: `sanitizeExternalText` usuwa znaki sterujące i ogranicza długość; pola wolnego tekstu (messageToSeller, note) NIE są przenoszone do `MarketOrder`; `taint: 'untrusted'`; nigdy bezpośrednio do promptu bez guardrails. `evt.order.received` powstaje przez `orderReceivedEvent(shopId, order)` ze stabilnym `eventId` (deduplikacja po stronie wydawcy).

## Mapowanie na port ACOS
`AllegroConnector` i `ShopifyConnector` implementują `MarketPort` (`listOrders`, `getOrder`, `updateOrderStatus`, `updateStock`), kontrukturalnie zgodny z `ShopPort` z K18 (shop-oss). Składnia portów identyczna; wspólna unifikacja typów (ShopOrder == MarketOrder) jest zostawiona Z1 (patrz Uwagi dla Z1). IN: `listOrders(since)`/`getOrder(id)` generują `evt.order.received` przez `orderReceivedEvent`; OUT: statusy i stany w trybie draft (plan bez wysyłki) lub execute (bramka + `decisionRef`).

Statusy: Allegro `status`/`fulfillment.status` → MarketStatus (BOUGHT/FILLED_IN/READY_FOR_PROCESSING→processing, CANCELLED→cancelled, NEW→pending, PROCESSING→processing, SENT/PICKED_UP→completed, RETURNED→refunded); OUT tylko NEW/PROCESSING/SENT. Shopify `financial_status`+`fulfillment_status` → MarketStatus (fulfilled→completed, restocked→refunded, pending→pending, paid/authorized/partially_paid→processing, refunded/partially_refunded→refunded, voided→cancelled); OUT tylko completed przez fulfillment.

## Fixture'y
Syntetyczne w kształtach odpowiedzi z dokumentacji (URL i data odczytu w tabeli Źródła oraz komentarzu na początku pliku testu). Wartości (id, numery, tokeny) syntetyczne; brak kont testowych, nic nie wysłano do realnych usług.

## Uwagi dla Z1
- Import `@acos/connector-sdk` rozwiązuje się przez ręczne dowiązanie `node_modules/@acos/*` (tak samo jak shop-oss); `pnpm install` odtworzy je poprawnie. `pnpm-lock.yaml` i rejestracja w `compose.ts`/`module-flags.ts` należą do Z1.
- SDK transport (`HttpRequest.method`) nie obsługuje PATCH; jeśli Z0 rozszerzy typ o PATCH, Allegro można przełączyć z komendy PUT na `PATCH /sale/product-offers/{offerId}` (prostsze, pojedyncza oferta).
- Temat zdarzenia `evt.order.received` narusza regułę lintu "Tematy NATS tylko z packages/contracts/src/subjects.ts" (identycznie jak w shop-oss, K18); docelowo zarejestrować temat w subjects.ts (Z1) i użyć wspólnej stałej, tu zostawiono literalnie.
- Shopify: warto rozważyć przejście na Admin GraphQL API (REST legacy od 2024-10, nowe aplikacje publiczne wymagają GraphQL od 2025-04); REST wystarcza dla aplikacji prywatnych/custom. Wersja kwartalna (tu przypięta `2026-01`; dokumentacja pokazuje `2026-10`) wymaga decyzji przy wdrożeniu.
- `execute` dla Shopify wymaga `fulfillmentLocationId`; Allegro wymaga `resolveOfferId` dla zmiany stanu oferty.

## Wynik
- Pakiet `packages/connectors/shop-market` (port `MarketPort`, `AllegroConnector`, `ShopifyConnector`, atrapa `FakeShopMarketConnector`, manifest, `commandIdFromKey`).
- 29 testów: `~/scripts/test-lock.sh pnpm exec vitest run packages/connectors/shop-market/test/shop-market.contract.test.ts` → PASS (2026-12-12); `pnpm --filter @acos/connector-shop-market build` → PASS.
- Niezweryfikowany na żywo (brak kont); do potwierdzenia na żywo: lista wartości `fulfillment.status` Allegro, przypięta wersja Shopify, kształty fulfillment/inventory.
- Commit: 0e1cf77b (pakiet + docs + ADR), naprawa fixture tokenu w teście: 4df2bffa (gitleaks generic-api-key false positive na wartosci fikcyjnej, zmieniona na base64).
