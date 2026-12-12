# Smoke P0 po instalacji (staging)

Skrypt: `infra/ops/smoke-p0.sh`. Uruchamiaj po `infra/install/install.sh` / `staging-up.sh`, w dzień (cisza nocna 19:00-06:55). Wymaga tylko `docker`. Nie zmienia danych (jedynie plik próbny w katalogu WORM, usuwany od razu).

Wszystkie sprawdzenia idą przez `docker exec` do kontenerów instancji. Nie potrzeba portów NATS ani Postgresa na hoście, klienta `nats`, `DATABASE_URL` ani tokenu w historii powłoki (token metryk skrypt czyta ze środowiska kontenera core).

## Sprawdzenia
| # | Co | Warunek zaliczenia |
|---|---|---|
| 0 | kontener core | healthcheck `healthy` (lub `running` bez healthchecku) |
| 1 | `/healthz` | HTTP 200 i `"status":"ok"` (zapytanie z wnętrza kontenera core) |
| 2 | `/metrics` | bez tokenu 401/403/404, z `Authorization: Bearer $ACOS_METRICS_TOKEN` 200; token z kontenera core |
| 3 | rola aplikacji | core ma `ACOS_DB_APP_USER`; ta rola ma LOGIN i nie ma superuser, bypassrls, createrole, createdb |
| 4 | WORM | katalog `AUDIT_WORM_DIR` kontenera core (domyślnie `/var/lib/acos-worm`) zapisywalny |
| 5 | DLQ | strumień `DLQ` widoczny w monitoringu NATS (`jsz`, z wnętrza kontenera nats) |
| 6 | bank-exec | `BANK_EXEC_ENABLED` i `ACOS_BANK_EXEC_ENABLED` w kontenerze core puste lub `0` |

## Uruchomienie
```
ACOS_INSTANCE=staging infra/ops/smoke-p0.sh
```
`ACOS_INSTANCE` to nazwa instancji z `install.sh`; kontenery core, postgres i nats są znajdowane po etykietach projektu compose `acos-<nazwa>` (czyli `acos-<nazwa>-core-1` itd.). Bez `ACOS_INSTANCE` skrypt działa, gdy na hoście jest dokładnie jedna instancja `acos-*`. Kod wyjścia 0 = wszystko zielone, 1 = co najmniej jedna porażka (lista `FAIL:` na stderr).

## Zmienne (opcjonalne nadpisania)
`ACOS_INSTANCE`, `ACOS_COMPOSE_PROJECT` (pełna nazwa projektu), `ACOS_CORE_CONTAINER`, `ACOS_PG_CONTAINER`, `ACOS_NATS_CONTAINER` (nazwy kontenerów, gdy bez compose), `ACOS_PG_APP_ROLE` (domyślnie wartość `ACOS_DB_APP_USER` z core), `AUDIT_WORM_DIR`, `ACOS_DLQ_STREAM` (`DLQ`), `ACOS_DOCKER` (polecenie docker, używane przez test).

## Test skryptu
`infra/ops/test/smoke-p0.test.sh` (część `pnpm test:ops`) uruchamia skrypt z atrapą `docker`: scenariusz zielony oraz po jednej porażce na każde sprawdzenie. To dowodzi logiki skryptu, nie samej instalacji; pełny dowód to przebieg na stagingu.

## Warunki wstępne świeżej instalacji
Punkt 5 przechodzi dopiero, gdy strumienie JetStream zostały utworzone (`infra/nats/apply-streams.sh`); kolejność w `install.sh` i port NATS to osobna zmiana (audyt, sekcja 3.1). Punkt 3 wymaga provisioningu roli aplikacyjnej (`docs/runbooks/db-roles.md`) i `ACOS_DB_APP_USER` w compose.

## Typowe porażki
- Pkt 3 `core nie ma ACOS_DB_APP_USER`: core łączy się jako superuser bazy; ustaw login aplikacji (`provision-app-role`) i `ACOS_DB_APP_USER`.
- Pkt 3 `nie ma LOGIN`: rola `app_rw` jest NOLOGIN (rola grupowa); core musi używać osobnego loginu (np. `acos_app`) odziedziczonego z `app_rw`.
- Pkt 4: właściciel katalogu inny niż użytkownik core; popraw `chown`, atrybut `chattr +a` dotyczy pliku JSONL, nie katalogu.
- Pkt 5: nie zastosowano `infra/nats/apply-streams.sh`.
- `nie znaleziono jednoznacznie kontenerów`: ustaw `ACOS_INSTANCE`.

## E2E swiezej instalacji bez atrap
Skrypt: `infra/install/test/fresh-install-real.sh` (w `pnpm test:ops` tylko z `ACOS_E2E_REAL=1`, bo wymaga dzialajacego dockera). Stawia prawdziwy stos compose (postgres, nats, core) pod unikalna nazwa projektu `acos-e2e*` i losowym portem (`E2E_PORT`), instaluje przez `install.sh` z `ADMIN_LOGIN=e2e-admin`, a potem sprawdza: konto admina w `user_accounts`, wzrost `audit_head.seq` (zapis lancucha audytu na loginie `acos_app`/`app_rw`), tabele `cp_*` (0550), polaczenie jako `acos_app`. Nastepnie restartuje core i sprawdza, ze konto przezylo, `seq` nie cofnelo sie, core wrocil do `healthy`, a ponowny bootstrap jest idempotentny. Sprzata (`down -v`, usuniecie katalogu); `E2E_KEEP=1` zostawia stos do diagnozy.
Uruchomienie na serwerze testowym: dzien (skrypt sam odmawia po 18:50 i przed 07:00), `uptime` (load < 16), `nice -n 19 bash infra/install/test/fresh-install-real.sh`. W środowisku roboczym docker nie dziala, skrypt konczy sie wtedy komunikatem o pominieciu (kod 0).
