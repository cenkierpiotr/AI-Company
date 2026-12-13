# Runbook: numeracja migracji i luki

Katalog: `packages/db/migrations`. Stan na 2026-12-06: 195 plików, numery `0000` do `0431`, brak duplikatów. Runner (`packages/db/src/migrate.ts`) stosuje pliki w kolejności numerów i pilnuje sum kontrolnych już zastosowanych plików.

## Dlaczego są luki

Numery są rezerwowane blokami dla równoległych gałęzi fal (rejestr zaczął się w planie M0, sekcja "Rejestr migracji"). Dzięki temu dwie gałęzie robione jednocześnie nie zderzają się numerem. Niewykorzystana część bloku zostaje pusta, a luka jest zamierzona. Uwaga: ADR-0024 pkt 6 opisuje bloki per dział.

Luki nie szkodzą: runner nie wymaga ciągłości, a kolejność jest jednoznaczna. `assertContiguous` (`packages/db/src/ordering.ts`) bez opcji `allowGaps` zgłasza lukę; test `packages/db/test/migrations-order.test.ts` sprawdza tę funkcję na danych syntetycznych.

## Luki w numeracji (34 zakresy)

0019-0020, 0030, 0032, 0035, 0039, 0047-0059, 0073-0079, 0081-0084, 0086, 0088-0099, 0101-0109, 0115-0119, 0123-0124, 0127-0129, 0136-0139, 0144-0149, 0161-0169, 0186-0199, 0206-0219, 0224-0239, 0242-0259, 0265-0279, 0285, 0288, 0291, 0295-0299, 0309-0319, 0328-0339, 0358-0369, 0379, 0383-0399, 0406-0410, 0415-0419, 0422-0429.

Blok 0520-0529 zarezerwowany dla zadania J (rejestr odmów usunięcia, tabela `erasure_refusals`); ostatnia migracja bloku to `0520`. Ostatnia migracja bazowa to `0451_revoke_module_table_privileges`; numery powyżej 0451 poza zajętymi blokami są wolne (0432-0439, 0442-0449 zajęte lukami). Blok 0460-0469 zarezerwowany dla zmian ról bazy (P0-1, `db-roles.md`); na 2026-12-07 żadna z nich nie została użyta, bo provisioning loginu robi `packages/db/dist/cli.js provision-app-role`, a nie migracja (hasło nie może trafić do SQL w repo).

## Kolizja 0440 i migracja 0441

Dwie równoległe gałęzie (W7 engine-otel i W8 AI HR) wzięły ten sam numer `0440`. Kolizję usunięto: plik `0441_process_runtime.sql` zastąpił kolidującą migrację `0440`, a `0440_ai_hr_role_drafts.sql` zachowała swój numer. Przed scaleniem zawsze sprawdzaj duplikaty numeru (zasada 4 poniżej).

## Zasady dla nowych migracji

1. Nowy numer = pierwszy wolny numer w bloku swojej fali albo kolejny po największym istniejącym (obecnie `0452`). Nie wypełniaj starych luk wstecz: migracja o niższym numerze niż już zastosowane na produkcji zostałaby zastosowana poza kolejnością i może zależeć od schematu, którego tam jeszcze nie ma.
2. Nigdy nie zmieniaj ani nie zmieniaj nazwy zastosowanego pliku (suma kontrolna).
3. Jedna migracja = jeden spójny krok, forward-only. Odwrócenie tylko przez restore z kopii (`docs/runbooks/backup-restore.md`, `disaster-recovery.md`).
4. Przed scaleniem sprawdź brak duplikatów numeru: `ls packages/db/migrations | cut -c1-4 | sort | uniq -d` (puste wyjście = OK).
5. Po dodaniu migracji zaktualizuj zakres migracji w `README.md` i, jeśli powstaje nowy blok, wpis w ADR lub w tym runbooku.

## Szybka kontrola stanu

    ls packages/db/migrations | wc -l
    ls packages/db/migrations | tail -1
    ls packages/db/migrations | cut -c1-4 | sort | uniq -d

## Blok 0470-0479 (rezerwacja: gotowosc produkcyjna, 2026-12-07)

Blok 0470-0479 jest zarezerwowany dla prac z audytu CTO (bootstrap admina, metryki, DLQ intencji, SSRF). Zadanie B nie wymagalo zmian schematu (admin korzysta z `people` i `user_accounts`, DLQ z istniejacego strumienia NATS `DLQ`), wiec zadna migracja z tego bloku nie zostala dodana; numery 0470-0479 pozostaja wolne dla kolejnych krokow tej fali (np. rozszerzenie 0451 na pozostale prefiksy tabel).

## Migracja 0451 (REVOKE uprawnień modułów)

`0000_init` ma `ALTER DEFAULT PRIVILEGES ... GRANT SELECT, INSERT, UPDATE, DELETE TO app_rw`, więc samo `GRANT` w migracji modułu nie zdejmuje tabelowego UPDATE/DELETE. `0451` robi REVOKE dla tabel hr/ins/itsm/ledger/payroll/pol/qms/isms/webhook i `ai_hr_role_drafts`; kolumnowe GRANT zostają. Nowa migracja modułu append-only musi sama zrobić `REVOKE UPDATE, DELETE, TRUNCATE` na swoich tabelach.

## Blok 0480-0489 (backup/DR)

Zarezerwowany dla prac backup/DR. Do tej pory nie użyto żadnego numeru (zmiana backupu nie wymaga migracji).

## Blok 0510-0519 (audyt zgodności 2026-12-07)

Blok zarezerwowany dla poprawek z audytu persony C (zgodność i bezpieczeństwo finansowe). Zajęte: `0510_payroll_run_created_by` (SoD w płacach: kolumna `created_by` i CHECK `approved_by <> created_by`). Migracja nie dodaje tabel, więc nie wymaga REVOKE z 0451; `created_by` jest ustawiane tylko przy INSERT (brak kolumnowego UPDATE dla app_rw).

## Blok 0520-0529 (zadanie G, zgodnosc)

Zadanie G (retencja, ROPA/DPIA, etykieta AI) NIE uzylo zadnego numeru z bloku 0520-0529: zmiany dotycza kodu i dokumentow, bez zmian schematu. Blok pozostaje wolny dla kolejnych prac zgodnosci.

## Migracja 0520 (rejestr odmów usunięcia, prefiks `erasure_`)

`0520_erasure_refusals.sql` (art. 17 ust. 3 lit. b RODO) tworzy dziennik tylko do dopisywania. Prefiks `erasure_` jest nowy i NIE jest objęty warunkiem `relname ~` z 0451 (zastosowanej migracji nie wolno zmieniać), więc `REVOKE UPDATE, DELETE, TRUNCATE ... FROM app_rw` jest w samej migracji. Lista prefiksów objętych dotychczas przez 0451: `hr|ins|itsm|ledger|payroll|pol|qms|isms|webhook`; każdy kolejny prefiks tabel append-only dopisujemy tutaj i robimy REVOKE we własnej migracji. Test strukturalny: `packages/db/test/erasure-schema.test.ts`; test int (nie uruchamiany lokalnie): `apps/core/test/erasure/pg-erasure-store.int.test.ts`.

## Blok 0540-0549 (BLOKER 3: najmniejsze uprawnienia app_rw)

Zajęte: `0540_app_rw_least_privilege` (REVOKE UPDATE/DELETE/TRUNCATE dla wszystkich tabel `public` poza jawnymi listami wyjątków, z zachowaniem ACL kolumn jak w 0451, oraz `ALTER DEFAULT PRIVILEGES ... REVOKE UPDATE, DELETE, TRUNCATE ... FROM app_rw`). Od 0540 nowa tabela dostaje tylko SELECT i INSERT; potrzebny UPDATE/DELETE = jawny `GRANT` w migracji tabeli (najlepiej kolumnowy) oraz wpis w `packages/db/test/helpers/app-rw-privileges.ts` (listy: `APP_RW_UPDATE_TABLE_LEVEL`, `APP_RW_DELETE_TABLE_LEVEL`, `APP_RW_APPEND_ONLY`). Test `app-rw-privileges.test.ts` pada, gdy migracja doda tabelę bez klasyfikacji; `app-rw-privileges.int.test.ts` sprawdza `has_table_privilege` jako `app_rw` dla wszystkich tabel na prawdziwym Postgresie. Numery 0541-0549 wolne.

## Blok 0550-0559 (audyt gotowości produkcyjnej 2026-12-07: PII/DPA, rejestr odmów, smoke, NATS ACL)

Zarezerwowany dla poprawek z audytu gotowości produkcyjnej (BLOKER 5 i martwy kod). Zajęte: `0550_control_plane_state` (B2 audytu v2: tabele `cp_agents`, `cp_proposals`, `cp_idempotency`, stan control-plane trwały w Postgresie; uprawnienia app_rw: SELECT/INSERT oraz kolumnowy UPDATE statusu). Pozostałe numery 0551-0559 wolne.

## Blok 0600-0609 (polityki akceptacji, własna rola, mały zespół)

Zajęte: `0600`-`0602` (polityki akceptacji ADR-0025, intents auto-zatwierdzone), `0603_ai_hr_custom_role_drafts` (szkice własnych ról ADR-0026; kolumnowy GRANT UPDATE na decyzję), `0604_small_team_applications` (zapis zastosowanych rekomendacji kreatora ADR-0027; tylko SELECT i INSERT, dziennik dopisywany, bez REVOKE bo od 0540 domyślnie brak UPDATE/DELETE). Wpisy w `packages/db/test/helpers/app-rw-privileges.ts` i `text-columns-allowlist.ts` dodane. `0605_imap_checkpoints` (checkpointy IMAP ADR-0029; SELECT, INSERT, UPDATE wybranych kolumn). `0606_inbound_webhook_dedup` (dedup webhooków przychodzących ADR-0030). Numery 0607-0609 wolne.
