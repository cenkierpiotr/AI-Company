# ADR-0039: Zapis do ERP (Odoo, Comarch Optima)

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: ADR-0012, ADR-0018

## Kontekst

Istniejący `ErpAdapter` jest tylko do odczytu. Procesy order-to-cash i service-billing-invoice-draft potrzebują zapisu kontrahenta, zamówienia i faktury roboczej w ERP klienta.

## Decyzja

1. Osobny port `ErpWritePort` (pakiet `erp-extra`), nie rozszerzenie portu odczytu.
2. Odoo: External JSON-2 API (19.0), bo `/jsonrpc` i XML-RPC są wycofywane. Idempotencja przez wyszukanie po kluczu w `client_order_ref`/`ref`.
3. Optima: Comarch nie ma publicznego REST API, więc klient używa bramki REST firm trzecich (profil WebArm); adres to konfiguracja. Idempotencja przez `numerObcy` i `IdempotencyStore`; bez powtórek po 5xx.
4. Dokumenty tylko w stanie roboczym (Odoo bez `action_post`, Optima `bufor=1`); księguje człowiek.
5. Domyślnie tryb `draft` bez sieci; `execute` wymaga `decisionRef` i flagi `ACOS_ERP_EXTRA_ENABLED=1`.

## Alternatywy

- Natywny SDK Optimy (.NET/COM): wymaga Windows i licencji, poza zakresem.
- Odoo XML-RPC/JSON-RPC: wycofywane.

## Ryzyka

- Brak testu na żywo; kształt API wzięty z dokumentacji.
- Zależność od zewnętrznej bramki dla Optimy i jej profilu; domyślny magazyn idempotencji jest w pamięci.
