# Przewodnik wdrożenia ACOS dla operatora

Powiązane: [zmienne środowiskowe](zmienne-srodowiskowe.md), [checklista integracji](checklista-integracji.md), [rozwiązywanie problemów](rozwiazywanie-problemow.md).

## Wymagania

- Host z Dockerem i pluginem `docker compose`.
- Narzędzia wymagane przez instalator: `age-keygen`, `jq`, `openssl` (brak = instalator kończy się błędem).
- Zasoby: `docs/runbooks/capacity.md`.
- Definicja usług: `infra/compose/docker-compose.yml`. Profil `core` uruchamia `postgres`, `nats`, `core`, `agent-worker`. MinIO jest w profilu `docs`.

## Przygotowanie hosta

- Wybierz katalog instancji (`INSTANCE_ROOT`, domyślnie `/srv/acos`, poza repozytorium) i wolny port `APP_PORT` (1024-65535).
- Strefa czasowa `TZ=Europe/Warsaw`.
- Opcjonalnie katalog kotwicy audytu `AUDIT_WORM_DIR` (`docs/runbooks/audit-anchor.md`).

## Instalacja

```bash
INSTANCE_NAME=firma-a APP_PORT=3100 bash infra/install/install.sh
```

Parametry opcjonalne: `INSTANCE_ROOT`, `TZ`, `NIGHT_MODE` (`on|off`), `NIGHT_START` (`1900`), `NIGHT_END` (`0655`). Nazwa instancji: `^[a-z][a-z0-9-]{1,30}$`.

Skrypt:
1. Generuje sekrety do `$INSTANCE_ROOT/<nazwa>/secrets` (poza repozytorium), w tym parę kluczy age (`age.key`, `age.pub`).
2. Tworzy `compose.env` (w tym `AGE_KEY_FILE` `SECRETS_AGE_RECIPIENT` dla magazynu sekretów core i losowy `ACOS_PHONE_LOOKUP_KEY`) i projekt Compose `acos-<nazwa>`. Wymaga Docker Compose >= 2.24. Bez realnego dostawcy LLM w `app.env` (`ACOS_LLM_PROVIDER`) instalator odmawia, chyba że operator jawnie ustawi `ACOS_LLM_ALLOW_FAKE=1` (tylko staging/demo).
3. Uruchamia `up -d --build --wait --wait-timeout 180` (profil `core`).
4. Wykonuje migracje (`node packages/db/dist/cli.js`).
5. Stosuje strumienie NATS (`infra/nats/apply-streams.sh`).
6. Opcjonalnie ładuje Brand Kit (`BLUEPRINT_FILE` + `BRAND_LOAD_CMD`).

Ręczny start bez `install.sh` (`infra/bootstrap/bootstrap.sh`; skrypt uruchamia teraz także migracje, ale zalecaną ścieżką pozostaje `install.sh`, który generuje sekrety): w `infra/compose/.env` ustaw `AGE_KEY_FILE` (plik klucza prywatnego age poza repo, np. z `age-keygen -o`) oraz `SECRETS_AGE_RECIPIENT` (klucz publiczny `age1...`, `age-keygen -y`) oraz `ACOS_PHONE_LOOKUP_KEY` (losowy sekret, `openssl rand -hex 32`; na produkcji core bez niego nie wystartuje). Bez nich Compose odmówi startu, a core nie uruchomi się (wymaga `SECRETS_FILE`, `SECRETS_AGE_RECIPIENT`, `SECRETS_AGE_KEY_FILE`).

## Weryfikacja po instalacji

- `GET /healthz` na `127.0.0.1:<APP_PORT>` zwraca sukces.
- `docker compose -p acos-<nazwa> ps`: usługi `healthy`. `agent-worker` jest zdrowy, gdy `/tmp/heartbeat` odświeżono w ostatnich 30 s.
- Migracje zakończone bez błędu, strumienie NATS utworzone.
- Zalogowanie do UI przez reverse proxy z TLS; logi nie zawierają sekretów.

## Reverse proxy

- Core słucha wyłącznie na `127.0.0.1:<APP_PORT>`, nigdy na `0.0.0.0`.
- Przed nim postaw reverse proxy z TLS (cookie sesji ma flagę `Secure`).
- Ustaw `ACOS_TRUST_PROXY` na adresy/CIDR proxy (nie liczbę hopów).
- Rotacja certyfikatów: `infra/ops/rotate-certs.sh`.

## Aktualizacja i rollback

```bash
infra/install/update.sh <git-ref>
```

Skrypt robi kopię (`backup.sh`), przełącza ref, `up -d --build --wait`, migracje. Przy błędzie wraca do poprzedniego commita (kod wyjścia 1). Jeśli migracja zdążyła zmienić schemat, przywróć dane z kopii: `docs/runbooks/backup-restore.md`. Staging: `docs/runbooks/staging-dell.md`.

## Kopie zapasowe

`infra/ops/backup.sh` (wywoływany też przez `update.sh`), odtwarzanie wg `docs/runbooks/backup-restore.md`.

## Cisza nocna

Okno 19:00-06:55 (Europe/Warsaw). Przy `NIGHT_MODE=on` instalator nie startuje w nocy (`infra/ops/night-guard.sh`). Domyślnie `off`. Nie uruchamiaj ciężkich operacji w tym oknie.

## Bezpieczeństwo

- Domyślne tryby bezpieczne: poczta `draft`, telefonia `fake`, ERP `fake`. Przejście na żywo to jawna decyzja właściciela (patrz checklista integracji).
- Sekrety: pliki `*_FILE` (Docker secrets) poza repozytorium; tokeny integracji tylko w env procesu, nigdy w repo ani logach.
- Kotwica audytu: `AUDIT_WORM_DIR`.
