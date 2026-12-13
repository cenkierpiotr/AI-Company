# Sklepy open source: WooCommerce i PrestaShop (shop-oss)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: both (IN: zamówienia; OUT: status zamówienia, stan magazynowy)
Flaga: ACOS_SHOP_OSS_ENABLED (włącza tylko `1`)
Tryby: read (IN), draft (domyślny OUT), execute (assertMode + decisionRef + bramka)
Procesy: order-to-cash, logistics-fulfilment
Wersja API: WooCommerce `wc/v3`; PrestaShop webservice 1.7-9.x (`API_VERSION` w `src/index.ts`)

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://woocommerce.github.io/woocommerce-rest-api-docs/ | 2026-12-12 | Uwierzytelnianie: HTTPS = Basic (klucz:sekret), HTTP = OAuth 1.0a jednonogie (HMAC-SHA1/SHA256, okno 15 min, ciało nie jest podpisywane); paginacja `per_page`/`page`, nagłówki `X-WP-Total`, `X-WP-TotalPages`; `after` w ISO8601; błędy 400/401/404/500 z `code`/`message`/`data` |
| https://devdocs.prestashop-project.org/9/webservice/cheat-sheet/ | 2026-12-12 | `output_format=JSON`, `display=full`, `filter[pole]=[a,b]` (przedział), `sort=[pole_ASC]`, `limit=offset,ile`, `date=1` dla filtrów dat |
| https://devdocs.prestashop-project.org/9/webservice/ | 2026-12-12 | Strona główna: struktura dokumentacji (zasoby `orders`, `order_histories`, `stock_availables`) |

Uwaga rzetelności: strony zasobów (statusy zamówień Woo, pola produktu Woo, `order_histories`, `stock_availables`, uwierzytelnianie PrestaShop) nie zostały odczytane w całości; odpowiadające im fragmenty kodu opierają się na wiedzy ogólnej o API i są oznaczone jako "do weryfikacji" niżej.

## Mapowanie na port ACOS (`ShopPort`)
- `listOrders(since)`, `getOrder(id)`: IN, zwraca `ShopOrder` z `taint: 'untrusted'`; notatki klienta i inne pola wolnego tekstu NIE są przenoszone. `orderReceivedEvent(shopId, order)` buduje `evt.order.received` z `eventId = order:<platforma>:<shopId>:<id>` (deduplikacja po stronie wydawcy).
- `updateOrderStatus(id, status, op)`, `updateStock(sku, qty, op)`: OUT, tryb draft zwraca plan bez wysyłki.
- Kwoty w groszach (zakładamy 2 miejsca po przecinku; waluty o innym wykładniku do rozszerzenia).

## WooCommerce (`woocommerce.ts`)
- Zamówienia: `GET /wp-json/wc/v3/orders?after=&orderby=date&order=asc&per_page=100&page=N`, paginacja do `X-WP-TotalPages` (limit bezpieczeństwa 50 stron).
- Status: `PUT /orders/{id}` z `{status}` (wartość bezwzględna; przed zapisem odczyt bieżącego statusu, równy = `noop`). Statusy: pending, processing, on-hold, completed, cancelled, refunded, failed (do weryfikacji w sekcji Orders).
- Stan: `GET /products?sku=` potem `PUT /products/{id}` z `{manage_stock:true, stock_quantity:n}` (wartość bezwzględna, nie przyrost). Warianty produktów poza zakresem (do weryfikacji, czy `?sku=` zwraca wariant).
- Auth: HTTPS Basic; HTTP OAuth1 HMAC-SHA256 w query (`oauth1.ts`; nie ma wektora testowego z dokumentacji, test sprawdza determinizm i zależność od sekretu). Zalecane wyłącznie HTTPS.

## PrestaShop (`prestashop.ts`)
- Auth: klucz webservice jako nazwa użytkownika Basic, puste hasło (do weryfikacji w tutorialu "Creating access").
- Zamówienia: `GET /api/orders?output_format=JSON&display=full&date=1&filter[date_add]=[od,do]&sort=[id_ASC]&limit=offset,100`. Pusta lista w JSON to `[]`.
- Status: id stanów są konfigurowalne w sklepie, więc `stateMap` jest wymaganą konfiguracją; zmiana przez `POST /api/order_histories` (XML), poprzedzona odczytem stanu bieżącego, bo POST dopisuje wpis przy każdym wywołaniu.
- Stan: produkt po `filter[reference]`, rekord `stock_availables` po `id_product` i `id_product_attribute=0`, `PUT` XML z pełnym zestawem pól.
- Ograniczenia: brak e-maila kupującego (wymaga `GET /customers/{id}`), brak waluty (`id_currency`), brak wariantów (kombinacji).

## Limity i błędy
Mapowanie przez `mapHttpError`: 400/422 VALIDATION_FAILED, 401 UNAUTHENTICATED, 403 FORBIDDEN, 404 NOT_FOUND, 429 RATE_LIMITED (z `Retry-After`), 5xx UNAVAILABLE. Retry (`withRetry`) tylko dla GET i PUT; POST (order_histories) nie jest powtarzany. Treść błędu dostawcy nie trafia do komunikatu.

## Idempotencja
Każdy zapis ma `idempotencyKey` (magazyn `IdempotencyStore`; domyślnie pamięć procesu, w produkcji podpiąć trwały); to samo wywołanie dwa razy daje jeden zapis (`duplicate`). Zapisy są dodatkowo bezwzględne (status, stan), a PrestaShop sprawdza stan przed POST.

## Uwagi dla Z1
- Pakiet ma ręcznie utworzone dowiązania `node_modules/@acos/*` (ignorowane przez git); `pnpm install` je odtworzy. `pnpm-lock.yaml` i rejestracja w `compose.ts`/`module-flags.ts` należą do Z1.
- Testy używają `ReplayTransport` z SDK; brak sieci.

## Wynik
Testy kontraktowe: `packages/connectors/shop-oss/test/shop-oss.contract.test.ts`. Nic nie wysłano do realnych usług.
