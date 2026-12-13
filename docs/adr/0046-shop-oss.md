# ADR-0046: Konektor sklepów open source (WooCommerce, PrestaShop)

Status: przyjęta (zbudowany wg dokumentacji, niezweryfikowany na żywo)

## Decyzja
Jeden pakiet `packages/connectors/shop-oss` z portem `ShopPort` i dwoma klientami (`WooCommerceConnector`, `PrestaShopConnector`) opartymi o `HttpTransport` z SDK. IN: zamówienia jako `evt.order.received` (treść nieufna). OUT: status i stan magazynowy, domyślnie draft; execute wymaga bramki i `decisionRef`.

## Alternatywy
- Osobne pakiety per sklep: odrzucone, port i logika bezpieczeństwa wspólne.
- Webhooki sklepów zamiast pollingu: możliwe później przez weryfikatory K2; polling jest prostszy i niezależny od konfiguracji sklepu.
- Przyrostowe zmiany stanu (delta): odrzucone, nie są idempotentne.

## Ryzyka
- Brak testu na żywo; fragmenty API oznaczone w `docs/connectors/shop-oss.md` jako do weryfikacji (statusy Woo, `order_histories`, auth PrestaShop).
- Magazyn kluczy idempotencji domyślnie w pamięci procesu: restart zeruje, ale zapisy są bezwzględne i sprawdzają stan przed zmianą, więc skutek się nie dubluje.
- OAuth1 po HTTP jest słabszy niż HTTPS Basic; zalecany wyłącznie HTTPS.
- Id stanów zamówień PrestaShop zależą od sklepu: wymagana konfiguracja `stateMap`.
