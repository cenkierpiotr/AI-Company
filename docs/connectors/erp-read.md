# ERP odczyt (erp-read)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: in
Flaga: ACOS_ERP_READ_ENABLED (włącza tylko `1`)
Tryby: read (jedyny)
Procesy: order-to-cash, collections, accounting-close, p2p
Kod: `packages/connectors/erp-adapter/src/read/` (nowe pliki; istniejące `providers/*.ts` bez zmian)
Wersja API: stałe `*_READ_API_VERSION` w każdym pliku dostawcy

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://github.com/fakturownia/api (README.md) | 2026-12-12 | Bearer, `page`/`per_page` (max 100), `/clients.json`, `/products.json?page=`, `/invoices.json` (`period=more`, `date_from`, `date_to`), pola klienta, produktu (`code`, `price_net`, `stock_level`, `quantity_unit`, `limited`, `disabled`) i faktury (`price_gross`, `paid`, `payment_to`, `status`) |
| https://doc.wfirma.pl (find, kontrahenci, towary, faktury) | 2026-12-12 (przez komentarze i kod `providers/wfirma.ts`) | POST `/<moduł>/find` z `parameters.page`/`limit`, struktura odpowiedzi, status `OK` |
| https://github.com/infakt/infakt-mcp (README) | 2026-12-12 | `limit`/`offset` (max 100), host `api.infakt.pl`, nagłówek `X-inFakt-ApiKey` |
| https://api.ifirma.pl | 2026-12-12 | brak listy kontrahentów i towarów w publicznej dokumentacji |

Dokumentacja inFakt (docs.infakt.pl) jest za captcha, więc nazwy pól inFakt oraz pól `goods`/`invoices` wFirmy są NIEZWERYFIKOWANE; zapisano je w komentarzach plików.

## Port
`ErpReadPort { contractors(page); products(page); balances(asOf) }` (`src/read/types.ts`). `contractors`/`products` zwracają `ErpPage` (`items`, `nextPage`), `balances` zbiera wszystkie strony (limit `MAX_PAGES` = 200) i zwraca salda należności per kontrahent i waluta (otwarte, przeterminowane na dzień `asOf`). NIP wyłącznie jako skrót SHA-256. Każdy rekord ma `taint: 'untrusted'`.

## Dostawcy
| Dostawca | Kontrahenci | Towary | Salda | Uwagi |
|---|---|---|---|---|
| Fakturownia | tak | tak | z faktur sprzedaży (`price_gross - paid`) | najlepiej udokumentowany |
| wFirma | tak | tak | z `invoices/find` (`total - alreadypaid`) | pola goods/invoices niezweryfikowane |
| inFakt | tak | tak | z `invoices.json` (`gross_price - paid_price`, grosze) | wszystkie pola niezweryfikowane |
| iFirma | nie | nie | nie | jawny błąd `ERP_READ_UNSUPPORTED`, nic nie zgadujemy |

## Limity i błędy
Powtórzenia (`readRetry`, backoff z jitterem, maks. 3 próby) dla 429, 5xx, 408, 425 i błędów sieci; 401/403/404 bez powtórzeń. `FetchLike` nie zwraca nagłówków, więc `Retry-After` nie jest czytany (backoff zastępczy). Błąd nie zawiera nagłówków ani tokenu. Uszkodzony rekord trafia do `drainSkipped()` i nie przerywa listowania. Pusta odpowiedź daje pustą stronę.

## Idempotencja
Wyłącznie GET (wFirma: POST `find` jako zapytanie bez skutków ubocznych). Dwa wywołania dają ten sam wynik, brak zapisów do ERP.

## Uwagi dla Z1
- Rejestracja: `export * from './read/index.js'` w `src/index.ts` (plik wspólny, nie ruszany tu) oraz wpis `./read` w `exports` pakietu, jeśli potrzebny.
- `connectorManifest` ma lokalny typ strukturalnie zgodny z `ConnectorManifest` z SDK (pakiet nie zależy od SDK); można zamienić na `import type`.
- Flaga `ACOS_ERP_READ_ENABLED` do `module-flags.ts`.

## Wynik
Zbudowane: port, 3 czytniki, iFirma jako jawny brak, atrapa, manifest, testy kontraktowe (`test/erp-read.contract.test.ts`). Brak testu na żywo (brak kont).
