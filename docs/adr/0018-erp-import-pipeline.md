# ADR-0018: Potok importu ERP (H-02, I-03)

Status: przyjęty (potok w pakiecie); integracja w rdzeniu w toku (I-03). Data: 2026-12-02.

## Kontekst
- Kod potoku: `packages/connectors/erp-adapter/src/pipeline/{import,retry,rate-limit,clock}.ts`.
- ERP jest tylko do odczytu. Dostawcy: `fake`, `fakturownia`, `wfirma`, `infakt`, `ifirma`; wybór przez `ERP_PROVIDER`, domyślnie `fake`. Pierwszy ERP: ADR-0012.

## Decyzja
### Import
- `runImport(deps, since)` pobiera `listPurchaseOrders(since)` i `listGoodsReceipts(since)`, każde pobranie przez `withRetry`.
- Dedup po kluczu `provider:kind:externalId` (`kind`: `purchase_order` lub `goods_receipt`; id to `poNumber` lub `grNumber`) w `ImportedKeyStore` oraz w obrębie paczki. `MemoryKeyStore` służy testom, w produkcji ma być tabela w DB.
- Zapis per rekord przez `ImportSink`. Klucz trafia do magazynu dopiero po udanym zapisie, więc nieudane rekordy wrócą przy kolejnym imporcie. Awaria jednego źródła lub zapisu nie przerywa reszty.
- `ImportReport`: `fetched`, `imported`, `duplicates`, `failures`, `retries`, `status`. `failed` = nic nie zaimportowano i były błędy; `partial` = były błędy, ale coś zaimportowano lub były duplikaty.

### Retry
- `maxAttempts` 5, `baseDelayMs` 500, `maxDelayMs` 30000; full jitter z `[0, min(max, base * 2^(attempt-1))]`.
- Ponawiane tylko: status 0 (sieć, timeout), 408, 425, 429, 5xx. Nie ponawiamy 4xx ani błędów parsowania. `Clock` i `Random` są wstrzykiwane.

### Limity zapytań
- `RateLimiter` (okno przesuwne), `RateLimiterRegistry` (jeden limiter na dostawcę), `rateLimitedFetch` (każde zapytanie HTTP, także strony i ponowienia, zajmuje miejsce).
- Domyślnie: fake 1000/s, fakturownia 60/min, wfirma 30/min, infakt 60/min, ifirma 60/min. Limity oficjalne niezweryfikowane (`docs/integrations/erp-verification.md`); nadpisywalne konfiguracją.

### Scheduler i claim (I-03, fala 39)
- Scheduler w rdzeniu (`apps/core/src/p2p/erp-import`), migracja 0155, trasy status/runs/run, okno 07:00-18:30 `Europe/Warsaw`.
- Flaga `ERP_IMPORT_ENABLED=1` (domyślnie wyłączona), zakres początkowy `ERP_IMPORT_LOOKBACK_DAYS` (1-3650).
- Atomowy claim klucza zewnętrznego w tabeli `erp_import_claims` (migracja 0158): pierwszy INSERT wygrywa, porzucony claim starszy niż TTL można przejąć; chroni przed równoległymi instancjami (wcześniejsze `has()` potem `save()` było wyścigiem).

## Konsekwencje
- Brak zapisu do ERP.
- Dedup wymaga stabilnych numerów dokumentów.
- Limity i paginację trzeba zweryfikować na żywych kontach.
