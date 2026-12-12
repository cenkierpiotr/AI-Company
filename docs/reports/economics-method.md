# Metoda liczenia ekonomii (M3-T12)

Dane do bramki ekonomii (review W7). Wszystkie liczby sa zbiorcze, bez osob.

## Pomiar bazowy (czas reczny)
- Tabela `manual_baseline`: `invoice_ref` (kod pozycji), `started_at`, `finished_at`, `person` (pseudonim, nie dane osobowe), `steps` (lista `nazwa:sekundy`).
- Import z CSV (`invoice_ref,started_at,finished_at,person,steps`) przez `POST /api/v1/metrics/baseline`; idempotentny po `(invoice_ref, person, started_at)`.
- Wymagane minimum: 30 faktur zmierzonych recznie (stoper lub formularz). Mediana czasu to wartosc odniesienia.

## Metryki per faktura (`process_metrics`)
- Koszt tokenow: suma `cost_minor` z `llm_calls` o statusie `ok` i `fallback` (bledy i blokady nie sa rozliczane). Kwoty w groszach.
- Koszt infrastruktury: `infra_cost_minor` przypisany do faktury (udzial stalego kosztu hosta).
- Czas czlowieka: suma `decided_at - shown_at` z `evt.approval.decided` dla zatwierdzen faktury; pozycje bez `shown_at` licza sie do `decisions`, ale nie do czasu; ujemne odstepy sa obcinane do 0.
- `edited`: prawda, gdy jakakolwiek decyzja dla faktury byla edycja.

## Raport
- Koszt na fakture: srednia z (`token_cost_minor` + `infra_cost_minor`).
- Czas na decyzje: mediana z `human_seconds / decisions` po fakturach.
- Odsetek zatwierdzen bez edycji: faktury z `edited = false` przez wszystkie.
- Oszczednosc czasu wzgledem bazy: `1 - mediana(human_seconds) / mediana(baseline)`.
- Widok: `/admin/ekonomia` (rola compliance), dane z `GET /api/v1/metrics/economics`.

## Ograniczenia
- Eksport OTel do Postgres: metryki zapisuje `PgProcessMetricsStore` z zdarzen procesu; podpiecie na zywo wymaga G4 (dane produkcyjne).
- Pomiar bazowy z 30 faktur zbiera uzytkownik w fali B; do tego czasu `meetsMinimum = false` i oszczednosc jest informacyjna.
