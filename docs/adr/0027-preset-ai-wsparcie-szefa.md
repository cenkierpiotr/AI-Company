# ADR-0027: Preset "AI do wsparcia szefa" i kreator obsady

- Status: przyjęty
- Data: 2026-12-12
- Powiązane: ADR-0014, ADR-0023, ADR-0024, ADR-0025
- Spec: (dokument roboczy, poza tym repozytorium)

## Kontekst

Szef bez zespołu potrzebuje małej obsady biura, która wesprze go w codziennych zadaniach administracyjnych, dokumentowych i komunikacyjnych. ADR-0024 wprowadza moduły z flagami, a ADR-0025 polityki akceptacji. Potrzebny jest preset i kreator, które pokażą rekomendowany zestaw ról bez omijania mechanizmów zgody i bez automatycznego włączania uprawnień wykonawczych. Rozwiązanie ma być bezpieczne domyślnie i łatwe do wycofania.

## Decyzja

1. Moduł `apps/core/src/small-team` z flagą `SMALL_TEAM_ENABLED`, domyślnie `0` (włącza tylko dokładnie `1`).
2. Preset `boss_support` z czterema rolami: Asystent szefa, Sekretarz dokumentów i umów, Referent obiegu faktur, Recepcja i obsługa zgłoszeń.
3. Preset tylko rekomenduje. Nie włącza flag, nie zapisuje polityk akceptacji, nie tworzy agentów. Flag wykonawczych (np. `BANK_EXEC`, `KSEF_WRITE`) nie rekomenduje nigdy; rekomendowane są wyłącznie flagi modułów działowych (`LEGAL_ENABLED`, `LEDGER_ENABLED`, `SUPPORT_ENABLED`).
4. Domyślne polityki akceptacji: baza preset Zrównoważony (ADR-0025), a `payment`, `tax_filing`, `contract_legal`, `data_deletion`, `hr_hiring` i `email_external` zawsze `require_approval`. E-podpis wyłącznie człowiek (ADR-0014).
5. Kreator "którego pracownika AI Ci brakuje": cztery pytania tak/nie, czysta funkcja `recommendStaff`. Nieznane pytanie lub odpowiedź inna niż boolean kończy się błędem (fail closed); same odpowiedzi "nie" dają wynik pusty.
6. Trasy `GET /api/v1/small-team/preset`, `GET /api/v1/small-team/questions` i `POST /api/v1/small-team/recommend`: tylko odczyt i rekomendacja, wymagają zalogowania, przy wyłączonym module odpowiadają `409`.
7. Persony biura (dział `biuro`, autonomia 1) w `config/personas/personas-biuro.json`, manifesty agentów w `agents/office/*.yaml` (`max_autonomy: 1`, bez własnego progu płatności).

## Odrzucone alternatywy

- Auto-włączanie flag przez preset: narusza zasadę, że flagi i polityki zmienia wyłącznie człowiek z audytem.
- Dopisanie person biura do katalogu 418 person: zmienia `PERSONA_COUNT` i koliduje z innymi zmianami katalogu. Osobny plik jest odwracalny i nie rusza kanonicznego katalogu.

## Konsekwencje

- Brak zmian w bazie danych: moduł niczego nie zapisuje.
- Zastosowanie rekomendacji (włączenie flag, zapis polityk, zatrudnienie agentów) pozostaje osobnymi, jawnymi akcjami człowieka (polityki: panel Akceptacje, ADR-0025).
- Poza zakresem tego etapu: interfejs kreatora, zapis rekomendacji i wywołanie kreatora przez agenta HR.
- Odwracalność: `SMALL_TEAM_ENABLED=0` wyłącza trasy; nic poza tym nie wymaga cofania.
- Testy: `apps/core/test/small-team/small-team.test.ts`.
