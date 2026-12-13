# ERP zapis: Odoo i Comarch Optima (erp-extra)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_ERP_EXTRA_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny), execute (assertMode + `decisionRef`)
Procesy: order-to-cash, service-billing-invoice-draft
Wersja API: Odoo 19.0 External JSON-2 (`/json/2`); Optima: bramka REST firm trzecich (profil WebArm)

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://www.odoo.com/documentation/19.0/developer/reference/external_api.html | 2026-12-12 | Opis External API, wycofywanie `/jsonrpc` i XML-RPC na rzecz JSON-2 |
| https://www.odoo.com/documentation/19.0/developer/reference/external_json2_api.html | 2026-12-12 | Ścieżka `/json/2/<model>/<metoda>`, nagłówki `Authorization: bearer`, `X-Odoo-Database`, kształt odpowiedzi |
| https://webarm.pl/optima-api/encje/ | 2026-12-12 | Encje kontrahentów i faktur sprzedaży, nagłówki `X-Api-Key`, `X-Optima-Firma` |

## Endpointy i uwierzytelnianie
- Odoo: `POST {instancja}/json/2/res.partner|sale.order|account.move|product.product/{search,search_read,create,write}`; klucz API użytkownika w `Authorization: bearer`, baza w `X-Odoo-Database`. Sekret: `odoo:api_key`.
- Optima: Comarch nie udostępnia publicznego, oficjalnego REST API dla Optimy (SDK/CDN OPT!API jest biblioteką .NET/COM, nie usługą HTTP). Klient mówi z bramką REST firm trzecich (profil WebArm): `/api/kontrahenci/`, `/api/dokumenty/faktury-sprzedazy/`. Adres bramki jest konfiguracją transportu. Sekret: `optima:api_key`.

## Limity i kody błędów (mapowanie przez mapHttpError)
Każdy kod inny niż 2xx przechodzi przez `mapHttpError` (429 z `Retry-After`, 4xx, 5xx). Brak SKU lub kontrahenta w ERP = błąd 422/404 (najpierw `upsertPartner`, produkty muszą istnieć).

## Idempotencja (klucz, test "dwa razy to samo = jeden skutek")
- Odoo: klucz w polu `client_order_ref` (zamówienie) lub `ref` (faktura), przed utworzeniem `search` po kluczu; kontrahent po `ref`. Powtórki po 5xx są bezpieczne (szukaj, potem utwórz).
- Optima: klucz w `numerObcy`, bramka nie ma natywnej idempotencji, więc wyniki trzyma `IdempotencyStore` (domyślnie w pamięci; do produkcji trzeba trwałego). Zapisy nie są powtarzane po 5xx/timeout (wynik niejednoznaczny), tylko po 429.
- Wywołania równoległe z tym samym kluczem są zwijane (`InFlight`).

## Nieufna treść (taint/untrusted, ścieżka guardrails)
Konektor tylko zapisuje; odpowiedzi ERP są parsowane ścisłe i nie trafiają do promptów. Dane wejściowe pochodzą z procesów po akceptacji.

## Mapowanie na port ACOS
`ErpWritePort`: `upsertPartner`, `createSalesOrder` (Odoo `sale.order`; Optima: NOT_SUPPORTED), `createSalesInvoiceDraft` (Odoo `account.move` bez `action_post`; Optima `bufor=1`). Dokumenty nigdy nie są księgowane przez konektor. `draft` nie wykonuje żadnych wywołań sieciowych i zwraca podgląd ładunku. Rejestracja w `registry.ts` zostaje do Z1.

## Fixture'y (źródło, URL, data)
Kształty odpowiedzi z dokumentacji wyżej (odczyt 2026-12-12); adnotacje w `test/erp-extra.contract.test.ts`. Brak sekretów w nagraniach.

## Uwagi dla Z1 (zależności do instalacji, linki workspace, wpisy do compose.ts i module-flags.ts)
- Zależności: tylko `@acos/connector-sdk`, `@acos/contracts` (workspace), `pnpm install` w korzeniu.
- Dopisać `ACOS_ERP_EXTRA_ENABLED` do module-flags.ts oraz fabrykę w compose.ts.
- Do produkcji Optimy: trwały `IdempotencyStore` i potwierdzenie wybranej bramki REST.

## Wynik (co zrobione, hash commita, BLOKER, liczba testów)
Zob. ADR-0039 i podsumowanie commita. Brak testu na żywo (brak kont Odoo/Optima).
