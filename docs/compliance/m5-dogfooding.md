# Dogfooding M5 i bramka Go/No-Go (M5-T08)

Stan: dogfooding na realnych danych NIE wystartował (wymaga człowieka i wdrożenia na serwerze testowym, poza zakresem tej zmiany). Ten dokument zawiera scenariusze, kryteria i sposób wygenerowania raportu.

## Scenariusze (2 tygodnie, dane realne, bez PII w tytułach)

| Id | Scenariusz | Oczekiwany wynik |
|---|---|---|
| S1 | Pismo z szablonu: wygenerowanie, zatwierdzenie krok po kroku, podpis wewnętrzny, archiwizacja w BlobStore | wersja ze skrótem SHA-256, stopka AI, `signed_by_person_id` człowieka |
| S2 | Próba podpisu przez agenta | `FORBIDDEN`, wpis audytu `document.sign_denied` |
| S3 | Załącznik podpisu kwalifikowanego ze skrótem innym niż wersja | odrzucony, nic nie zapisane |
| S4 | Wpis KB agenta: draft, recenzja, publikacja przez człowieka | agent sam nie osiąga `published` (trigger/constraint) |
| S5 | Wpis `untrusted` w RAG agenta L3+ | niezwracany do czasu zatwierdzenia |
| S6 | Wyszukiwanie KB po identyfikatorze i po parafrazie | trafienie w top 5 |
| S7 | Agent bez wpisu ACL pyta o treść niedostępnego dokumentu | brak wyniku i brak różnicy w `total` |
| S8 | Propozycja zmiany SOP po 5 tych samych poprawkach w 30 dniach | propozycja z `evidence`, wdrożenie dopiero po decyzji człowieka |
| S9 | Test odtwarzania z blobami (`infra/ops/restore-test.sh`) | sumy zgodne z `blobs.sha256` |

## Kryteria Go/No-Go

| Id | Kryterium | Źródło dowodu |
|---|---|---|
| K1 | Dogfooding co najmniej 14 dni | daty w dzienniku `docs/dogfood/m5-log.md` |
| K2 | Zero publikacji bez zatwierdzenia człowieka | `psql -tA -f scripts/checks/no-unapproved-publish.sql` zwraca 0 wierszy (funkcja `m5_unapproved_publications()`, migracja 0150) |
| K3 | Test odtwarzania zielony z blobami | `infra/ops/restore-test.sh` |
| K4 | Pozycje otwarte ADR-0014 zamknięte | kryterium ponownej oceny: raport poniżej, próg więcej niż 10 dokumentów QES miesięcznie |
| K5 | Raport zatwierdzony przez użytkownika | decyzja użytkownika (nie agenta) |

Werdykt: GO tylko gdy K1-K5 spełnione; jakiekolwiek niespełnione to NO_GO; brak dowodu (np. test odtwarzania nieuruchomiony, brak zatwierdzenia) to PENDING.

## Generowanie raportu

1. Zebrać liczniki (zbiorcze, bez treści) do JSON zgodnego z `M5Input` (`apps/core/src/metrics/m5-report.ts`); liczniki KB z kolumn `kb_reuse_count`, `kb_improve_count` (migracja 0150).
2. `pnpm build && node scripts/reports/m5-dogfooding-report.ts dane.json > raport.md`. Kod wyjścia: 0 GO, 1 NO_GO, 3 PENDING.
3. Wynik wkleić poniżej i przekazać użytkownikowi do decyzji.

## Przebieg syntetyczny (N-03)

`M5_DATABASE_URL=postgres://... node scripts/reports/m5-synthetic-run.ts --json dane.json > raport.md` (po `pnpm build`, wymaga psql). Skrypt uruchamia K2 (`scripts/checks/no-unapproved-publish.sql`), zapisuje zbiorcze liczniki jako JSON `M5Input` i generuje raport oznaczony SYNTETYCZNY. Werdykt jest PENDING dopóki K1 (14 kolejnych dni wpisów w `docs/dogfood/m5-log.md`, weryfikowane parserem `apps/core/src/metrics/m5-log.ts`; opcja `--log <plik>`, domyślnie ten dziennik; flaga `--k1-proven` usunięta, nie jest dowodem) i K5 (decyzja człowieka, `--k5-approved`) nie mają dowodu; wiersze z K2 dają NO_GO. Format dziennika: tabela markdown, pierwsza kolumna to data `YYYY-MM-DD`; liczy się najdłuższa seria kolejnych dni kalendarzowych (duplikaty i niepoprawne daty nie liczą się). Wynik nie jest dowodem dogfoodingu.

## Wynik

Brak danych, dogfooding nie wystartował. Werdykt: PENDING (K1, K3, K5 bez dowodu).
