# ADR-0017: Eksport paczek KSeF i scheduler (H-01)

Status: przyjęty (fala 31/32). Data: 2026-12-02.

## Kontekst
- Eksport paczek KSeF wymaga podziału zakresu dat, obsługi limitów MF i idempotentnego zapisu faktur.
- Konektor: `packages/connectors/ksef-read/src/export.ts`. `planExports` dzieli zakres na okna do 100 dni (`MAX_WINDOW_MS`) oraz na typy podmiotu (`Subject1`, `Subject2`, `Subject3`, `SubjectAuthorized`).
- `KsefExportRunner`: `POST /invoices/exports`, odpytywanie statusu, pobieranie części, weryfikacja SHA-256, odszyfrowanie AES-256-CBC (klucz opakowany RSA-OAEP certyfikatem MF), rozpakowanie ZIP z limitami, obsługa `isTruncated`, dedup po numerze KSeF.
- Limiter `SlidingWindowLimiter` (`rate-limiter.ts`). Ograniczenia MF: do 10 równoległych eksportów, paczka do 10000 faktur lub 1 GB. Limity produkcyjne niezweryfikowane (`GET /rate-limits`).
- Źródło faktur: ADR-0011; opis protokołu: `docs/integrations/ksef-export.md`.

## Decyzja
Rdzeń: `apps/core/src/p2p/ksef-export/{wire,service,store,routes}.ts`.

### Flagi
- `KSEF_EXPORT_ENABLED=1` (tylko dokładnie `1`). Domyślnie wyłączone: zero sieci, zero pętli, trasy raportują `enabled: false`.
- `KSEF_EXPORT_SUBJECTS` (lista po przecinku, domyślnie `Subject2`) i `KSEF_EXPORT_LOOKBACK_DAYS` (1-3650, domyślnie 30); błędne wartości dają domyślne.
- Poświadczenia: `KSEF_ENV`, `KSEF_CONTEXT_NIP`, `KSEF_TOKEN`.

### Bieg
- `KsefExportService.runOnce`: okno od HWM (koniec ostatniego udanego biegu) minus zakładka 1 h (`overlapMs`) do teraz; bez HWM okno wstecz o `initialLookbackDays`.
- Zapis idempotentny po numerze KSeF (wynik: `imported` i `duplicates`). Magazyn `PgKsefExportStore`, migracja `packages/db/migrations/0154_ksef_export.sql`; `InMemoryKsefExportStore` do testów.
- Blokada równoległych biegów: flaga w procesie oraz `hasRunningSince` w bazie; bieg starszy niż 2 h (`STALE_RUN_MS`) uznajemy za porzucony.
- Błąd kończy bieg statusem `failed` z kodem (`KsefApiError` daje kod actionable, inaczej `EXPORT_FAILED`); HWM nie przesuwa się po błędzie.
- Guard okna pracy działa także w środku biegu (`shouldContinue` sprawdzane per partia w `runner.run`, fala 39): po wyjściu z okna 07:00-18:30 bieg kończy się statusem `failed` z kodem `WINDOW_CLOSED`, zapisane faktury zostają, a HWM nie przesuwa się za przerwane okno. Błąd późniejszego okna zachowuje postęp ukończonych okien (HWM = koniec ostatniego ukończonego).

### Scheduler
- `KsefExportLoop`: tick co 60 s, rytm wyznacza `IngestScheduler`: co 30 min, wyłącznie 07:00-18:30 `Europe/Warsaw` (cisza nocna), wstrzykiwany `Clock`.

### Trasy
- `GET /api/v1/p2p/ksef-export/status` i `/runs` (limit 1-100, domyślnie 20; dostęp dla ról poza `compliance`).
- `POST /api/v1/p2p/ksef-export/run`: tylko `admin`; `409 KSEF_EXPORT_DISABLED` przy wyłączeniu, `409 ALREADY_RUNNING` przy równoległym biegu.

## Konsekwencje
- Zgodność z produkcyjnym MF nie jest dowiedziona (testy na fake serwerze).
- Domyślnie tylko `Subject2`; historia ograniczona do lookbacku.
- Cisza nocna wstrzymuje biegi, zaległości nadrabia zakładka okna od HWM.
