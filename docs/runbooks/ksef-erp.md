# Runbook: eksport KSeF i import ERP (alerty I-07)

Reguly: `infra/prometheus/rules/acos-integrations.yml`. Panel Grafana: `infra/grafana/dashboards/acos-integrations.json` (import przez UI lub provisioning; zrodlo danych Prometheus).
Metryki: `apps/core/src/metrics/integration-metrics.ts`. Endpoint `GET /metrics` z `Authorization: Bearer $ACOS_METRICS_TOKEN` (bez zmiennej trasa nie istnieje). Scrape: `bearer_token_file` w jobie Prometheusa wskazuje plik z tokenem (sekret poza repo).

## Metryki
- `ksef_export_runs_total{status}`: `ok`, `failed`, `skipped` (inny bieg w toku).
- `ksef_export_errors_total{code}`: kod Actionable Error; `RATE_LIMITED` oznacza HTTP 429.
- `ksef_export_last_success_timestamp_seconds`: unix czas ostatniego sukcesu.
- `erp_import_runs_total{status}`, `erp_import_errors_total{reason}`, `erp_import_last_success_timestamp_seconds`: liczniki importu ERP (`ErpImportService` raportuje przez `IntegrationMetrics.recordErpImport`, podpiete w `createErpImport`). Status `ok` = sukces; bieg `partial` lub `failed` liczy sie jako `failed` z powodem `IMPORT_PARTIAL` lub `IMPORT_FAILED`. Przy `ERP_IMPORT_ENABLED` innym niz `1` seria jest pusta i alerty ERP nie odpalaja.
- Znaczniki ostatniego sukcesu (KSeF i ERP) po restarcie procesu sa inicjowane z bazy (`PgLastSuccessReader`: `max(finished_at)` z `ksef_export_runs` i `erp_import_runs` ze statusem `ok`, bez nowych migracji). Liczniki biegow i bledow startuja od zera po restarcie (to normalne dla `rate`/`increase`). Blad odczytu przy starcie nie blokuje aplikacji, a znacznik pojawia sie po pierwszym udanym biegu.

## Alerty i reakcja
| Alert | Znaczenie | Co robic |
|---|---|---|
| KsefExportErrors | bledy inne niz 429 | `GET` statusu eksportu, ostatni bieg ma `errorCode`; `UNAUTHENTICATED`/`FORBIDDEN` = token KSeF lub uprawnienia; `UNAVAILABLE` = awaria MF, poczekac |
| KsefExportRateLimited | HTTP 429 | limiter ma backoff z `Retry-After`; zmniejszyc czestotliwosc lub zakres (`initialLookbackDays`), nie uruchamiac recznie w petli |
| KsefExportNoSuccessInWorkWindow | brak sukcesu > 4 h, dni robocze 06:00-17:00 UTC (okno 07:00-18:30 Warszawa) | sprawdz `KSEF_EXPORT_ENABLED=1`, logi `ksef-export:`, zablokowany bieg (`STALE_RUN_MS` = 2 h) |
| ErpImportErrors / ErpImportNoSuccessInWorkWindow | import ERP | powod w etykiecie `reason`; sprawdz dostepnosc ERP i schemat |

Okno pracy w regule jest w UTC (`hour()` Prometheusa), z zapasem na CET i CEST. Alerty nie odpalaja w ciszy nocnej (19:00-06:55) ani w weekendy.

## Uwaga o restarcie
Znaczniki ostatniego sukcesu sa po restarcie odtwarzane z bazy (patrz wyzej), wiec seria nie znika, o ile w `ksef_export_runs` / `erp_import_runs` istnieje bieg ze statusem `ok`. Gdy go nie ma (swieza instalacja) albo odczyt przy starcie sie nie powiodl, serii brak do pierwszego udanego biegu i alert braku sukcesu nie odpali. Wtedy sprawdz `ksef_export_runs_total` i status eksportu w API.

## Okno pracy, przerwany bieg i claim ERP
- Eksport KSeF konczy sie w srodku biegu, gdy minie okno 07:00-18:30 (Warszawa): status `failed`, kod `WINDOW_CLOSED`, zapisane faktury zostaja, nastepny bieg w oknie zaczyna od niezmienionego HWM (zakladka 1 h, zapis idempotentny). To nie jest awaria; reaguj, gdy `WINDOW_CLOSED` powtarza sie kazdego dnia (zmniejsz `KSEF_EXPORT_LOOKBACK_DAYS` lub `KSEF_EXPORT_MAX_TASKS_PER_RUN`).
- Import ERP uzywa atomowego claimu kluczy w tabeli `erp_import_claims` (migracja 0158). Porzucony claim starszy niz TTL jest przejmowany automatycznie; ponowny bieg domyka dokumenty, ktorych nie zapisano. Przed wlaczeniem `ERP_IMPORT_ENABLED=1` upewnij sie, ze migracje dochodza do 0158.
