# ADR-0024: Moduły działowe z flagami, bloki migracji i operacje (fale 48-54)

Status: przyjęty (zbiorczy, spisany po fakcie). Data: 2026-12-06. Rozszerza ADR-0023; uzupełnia audyt (dokument roboczy, poza tym repozytorium) (punkt "ADR dla fal 48-54").

## Kontekst
Fale 48-54 dodały ok. 40 modułów działowych w `apps/core/src/<dzial>`. ADR-0023 ustalił kolejność działów i tryb draft, ale nie opisał wspólnych konwencji, które w tych falach wyrosły w praktyce. Bez zapisu operator nie wie, co włączać, a kolejne fale nie wiedzą, czego się trzymać.

## Decyzje

1. **Moduł = katalog `apps/core/src/<dzial>` z `wire.ts` i `routes.ts`.** `wire.ts` eksportuje `is<Modul>Enabled(env)` (`env['<MODUL>_ENABLED'] === '1'`) oraz fabrykę `create<Modul>`. Trasy rejestrują się tylko przy włączonej fladze. Wszystkie flagi są domyślnie wyłączone; pełna lista w `docs/operator/zmienne-srodowiskowe.md`, a w Compose każda ma wpis `${X:-0}`.
2. **Tryb draft i porty fake.** Porty zewnętrzne (CRM, bank, KSeF, urzędy, ERP) są w modułach atrapami (`Fake*`), akcje wychodzące kończą jako szkice z approval człowieka. Wyjątki wymagają osobnej flagi i decyzji właściciela: `BANK_EXEC_ENABLED`, `KSEF_WRITE_ENABLED`, `VENDOR_REGISTRIES_ENABLED`, `SALES_INVOICING_KSEF_MODE=sandbox`, `INDUSTRY_MODE=live`, `PROJECTS_DIRECTORY=real`.
3. **Zależności przez presety.** Moduł `industry` (fala 48) wiąże pakiety branżowe z listą flag modułowych (`apps/core/src/industry/types.ts`); Pakiet tylko rekomenduje flagi (`RECOMMENDABLE_FLAGS`); flag wykonawczych (np. `BANK_EXEC_ENABLED`, `KSEF_WRITE_ENABLED`) nigdy nie włącza, a `INDUSTRY_ENABLED` nie włącza innych flag.
4. **Dane wrażliwe (HR, płace).** Osobne retencje (`HR_RETENTION_DAYS` 1-730, `PAYROLL_RETENTION_DAYS` 1-3650), PII wyłącznie w mechanizmach crypto-shreddingu (ADR-0003, ADR-0020); błędna wartość retencji daje wartość domyślną, nie błąd startu.
5. **Progi w punktach bazowych** (`BUDGETING_VARIANCE_BPS`, `STRATEGY_KPI_ALERT_BPS`, zakres 1-100000; błędna wartość daje domyślną).
6. **Bloki numeracji migracji.** Każda fala dostaje blok numerów rezerwowanych dla równoległych gałęzi (np. 0200-0205 profile i branże, 0220-0223 księga, 0240-0241 sprzedaż, 0260-0264 projekty, 0280-0294 PMO/agile/rozliczenia/zmiana/lean, 0300-0308 ryzyko/kontrole/audyt wewnętrzny, 0320-0327 budżet/strategia/zarząd/płace, 0340-0357 ISMS/QMS/ITSM/BHP/polityki/ubezpieczenia, 0370-0382 zakupy/produkcja/utrzymanie/portale, 0400-0414 PR/IR/obiekty/grupa/wiedza, 0420-0421 B+R, 0430-0431 BI). Luki między blokami są zamierzone i opisane w `docs/runbooks/migrations-numbering.md`; Runner migracji stosuje pliki w kolejności numerów, a `assertContiguous` (`packages/db/src/ordering.ts`, używany w testach) z opcją `allowGaps` toleruje luki i wykrywa duplikaty.
7. **Eksploatacja.** Alerty rdzenia, kopii, DLQ i 5xx: `infra/prometheus/rules/acos-core.yml`. Odtwarzanie po awarii: `docs/runbooks/disaster-recovery.md` (RPO 24 h, RTO 4 h). Provisioning instancji: wyłącznie `infra/install/install.sh`; `bootstrap.sh` robi to samo ręcznie, łącznie z migracjami.

## Konsekwencje
- Nowy moduł musi: mieć flagę domyślnie wyłączoną, wpis w Compose (oba pliki), wiersz w `zmienne-srodowiskowe.md` i, jeśli ma migracje, wpis o bloku numerów w runbooku.
- Moduły nie są jeszcze objęte globalnym testem "każda trasa wymaga tokenu" (otwarty punkt P0 audytu); autoryzacja jest per-route przez `routeKit`.
- Metryki 5xx i DLQ pochodzą z reverse proxy i eksportera NATS, nie z rdzenia; rdzeń wystawia tylko metryki integracji i telefonii.
- Tworzenie tożsamości agentów w skali firmy realizuje osobny mechanizm `identities:seed` (poza zakresem tego ADR).
