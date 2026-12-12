# Przegląd dokumentacji po falach 36-41 (S-03)

Zakres: zmienne env (telefonia, p2p, erp, metrics, m5, identity-photo), runbooki, checklista integracji, ADR, README, `.ai/STATUS`. Zmieniono wyłącznie pliki `.md`, `.example`; kod `src` i testy nietknięte.

## Rozbieżności i poprawki
| Nr | Rozbieżność | Poprawka |
| :--- | :--- | :--- |
| 1 | `ERP_IMPORT_ENABLED` opisany jako "planowany, niewdrożony", mimo działającego schedulera | `zmienne-srodowiskowe.md`, README, `checklista-integracji.md`, ADR-0018 |
| 2 | Brak w `zmienne-srodowiskowe.md`: `ERP_IMPORT_LOOKBACK_DAYS`, `ACOS_OMNIUS_WEBHOOK_REQUIRE_TIMESTAMP` | dodane wiersze; zmienne testowe (`ACOS_TEST_DATABASE_URL`, `E2E_*`) opisane jako pominięte celowo |
| 3 | ADR-0019 twierdził "bez rozwiązywania DNS" (po P-01 jest resolver i przypięcie IP) | ADR-0019, runbook telefonii (diagnostyka `ssrf_blocked:*`), checklista telefonii |
| 4 | Runbook `ksef-erp.md` sam sobie przeczył (znacznik sukcesu "w pamięci" vs odczyt z bazy) | ujednolicone; dodana sekcja o `WINDOW_CLOSED` i claimie ERP (0158) |
| 5 | ADR-0017 bez guarda okna w środku biegu; ADR-0018 bez tabeli `erp_import_claims` | uzupełnione |
| 6 | README: faza "Brainstorming" i nieaktualny opis importu ERP | zaktualizowane (sekcja auto-sync `HUB-AUTO-STATUS` zostawiona, generuje ją hub-sync) |
| 7 | `.ai/STATUS.md`: stan fali 39-41 "w toku", HEAD nieaktualny | przepisane (fale 38-41 w main, 375 plików / 3077 testów, migracje do 0158) |
| 8 | Brak indeksu ADR | dodany `docs/adr/README.md` (0001-0020), linkowany z README |
| 9 | `.env.staging.example`, `infra/compose/.env.example` bez nowych flag | dodane zakomentowane flagi (telefonia, ESL, CIDR, KSeF, ERP, metryki, Omnius) |

## Zweryfikowane bez zmian
- Linki wewnętrzne w README, `.ai`, `docs/**` (117 plików): 0 martwych; ścieżki w backtickach do plików repo istnieją.
- `m5-dogfooding.md` zgodny z `m5-log.ts` (14 dni, K1); migracja 0150 w opisie.
- Runbook telefonii: ESL, CIDR/CGNAT, replay DLR już opisane w falach 38-41.
- Wiersze historyczne w `staging-dell.md` (migracje 0153-0156) to protokoły biegów, zostawione.
- `infra/install/instance.env.example` bez zmian (instalator, bez flag integracji).

## Bramka
pnpm install, build, typecheck, eslint --quiet, test:unit (375 plików / 3077 testów), schemas:check, golden:matrix:check: zielone.
