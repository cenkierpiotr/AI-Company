# Testy fali 45b na stagingu serwera testowego (pkt 1, 2, 3, 5, 8)

Data 5.12.2026. Load serwera testowego 10-60 (inne projekty), `nice -n 15`, jeden ciężki proces naraz.

## Wyniki
- Pkt 1 smoke: healthz ok, 88 migracji (0000-0159), admin bez tokenu 401.
- Pkt 2 E2E: harness `apps/web/e2e/server.ts` jest w pamięci (bez Postgresa i NATS), więc to nie jest test stosu stagingu. Vitest e2e 50 zaliczonych, 3 todo. Playwright apps/web 26/26 trzy razy z rzędu. tests/e2e evidence: 2 zaliczone, 3 pominięte uczciwie (brak trasy /evidence i endpointu field-edits).
- Realny błąd produktu: `LoginForm` przed hydracją wysyłał natywny GET, hasło trafiało do URL (`/login?login=..&password=..`). Poprawka: przycisk wyłączony do hydracji. Dodatkowo `/e2e/seed-batch` jest idempotentny.
- Pkt 3 chaos KSeF: polecenie `ksef-run` (apps/core/src/chaos/ksef-run.ts, ACOS_CHAOS_SYNTHETIC=1) na prawdziwym KsefExportService i PgKsefExportStore; blokada advisory 727001 i odzysk porzuconych biegów. 3 scenariusze (ksef-core-restart, nats-outage, postgres-restart) zielone, po odzysku: submissions 80, export_invoices 80, pending 0. Uwaga: syntetyczny bieg nie używa NATS, asercje są na bazie.
- Pkt 5 flaky handover.int: przyczyna to domyślny hookTimeout 10 s w `beforeAll` (createTestDb stosuje ok. 90 migracji), za mało przy load 20-30. Poprawka: `testTimeout 60000, hookTimeout 180000` w projekcie int. Zweryfikowane na serwerze testowym przy load 17-31: handover 3/3 i ksef-run 3/3, pełny bieg 38 plików zielony poza własnym testem ksef-run, naprawionym i powtórzonym.

## M5 1 h na stagingu (pkt 8)
Start 12:13:01, koniec 13:13:24 (Europe/Warsaw), kod z main d88fe9c, ze zdalnego katalogu na serwerze testowym przeciw Postgresowi stagingu (sieć docker). Load serwera testowego 47-63 przy starcie, 27 na końcu (inne projekty), więc czasy są zawyżone.
- Przebiegi: 60 (co 60 s), błędy wykonania 0, czas p95 0,440 s, max 0,598 s.
- Werdykt biznesowy 0 GO / 60 NO_GO / 0 PENDING: staging nie ma danych dogfood, więc NO_GO jest oczekiwany. Test dowodzi stabilności i czasu zapytania, nie progów T09.
- Raport: docs/reports/m5-load-1h-2026-12-05-1213.md.
- Wcześniejsza próba (10:07, ze stacji roboczej przez tunel) została ubita (Terminated) i jest nieważna.
