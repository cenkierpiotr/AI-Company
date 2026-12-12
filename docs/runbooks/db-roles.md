# Runbook: role bazy (runtime vs migracje)

Cel (P0-1 audytu CTO 2026-12-07): core w runtime nie jest superuserem, wiec GRANT/REVOKE (0004, 0011, 0060, 0451) naprawde obowiazuja.

## Model

- Admin (wlasciciel schematu, w compose `POSTGRES_USER`, domyslnie `acos`): tylko migracje i provisioning rol. Adres: `ACOS_DB_ADMIN_URL` (potem `DATABASE_URL`, a w kontenerze `POSTGRES_*` z `POSTGRES_PASSWORD_FILE`).
- Runtime (core): login `ACOS_DB_APP_USER` (domyslnie zalecany `acos_app`, NOSUPERUSER, czlonek `app_rw`), haslo z pliku `ACOS_DB_APP_PASSWORD_FILE` (Docker secret).
- Flaga: bez `ACOS_DB_APP_USER` core dziala w trybie legacy (jak dotad, z ostrzezeniem w logu gdy rola jest uprzywilejowana). Z `ACOS_DB_APP_USER` core przy starcie odmawia pracy, gdy rola ma superuser/createrole/createdb/bypassrls. `ACOS_DB_REQUIRE_NONSUPERUSER=1` wymusza to samo w trybie legacy.

## Wlaczenie na istniejacej instalacji

1. Wygeneruj haslo: `openssl rand -hex 24 > $SECRETS/acos_app_password` (chmod 600) i ustaw w `.env`: `ACOS_DB_APP_USER=acos_app`, `ACOS_DB_APP_PASSWORD_FILE=<sciezka>`.
2. Migracje (admin): `docker compose --profile core --profile admin run --rm migrate` (domyslna komenda `migrate`).
3. Provisioning loginu (admin, idempotentny): `docker compose --profile core --profile admin run --rm migrate provision-app-role`.
4. Restart core i agent-worker; w logu brak ostrzezenia P0-1. Test: `docker compose exec postgres psql -U acos_app -d acos -c "UPDATE audit_log SET id = id"` ma zwrocic `permission denied`.
5. Rollback: usun `ACOS_DB_APP_USER` z `.env` i zrestartuj core.

## Uwagi

- Nowe tabele dostaja prawa `app_rw` przez `ALTER DEFAULT PRIVILEGES` z 0000 tylko gdy tworzy je ta sama rola, ktora wykonala 0000 (admin). Migracji nie wolno uruchamiac rola `acos_app`.
- Backup `pg_dump --no-acl` gubi GRANT-y: po restore ponow `provision-app-role` i migracje (otwarte w P0-4 audytu).
- Zarezerwowany blok numerow migracji 0460-0469 (patrz `migrations-numbering.md`); ta zmiana nie dodala migracji SQL.

- `infra/install/install.sh` robi to automatycznie na swiezej instalacji: generuje `secrets/acos_app_password`, uruchamia Postgres i NATS, migracje i `provision-app-role` kontem admina (profil `admin`), dopiero potem core i worker.

## Login workera (audyt v4, P1-A)

Login `ACOS_DB_WORKER_USER` (rola `app_worker`) ma osobny sekret `acos_worker_password` (`ACOS_DB_WORKER_PASSWORD_FILE`), inny niż `acos_app_password`; `provision-app-role` odmawia, gdy hasła są równe. Instancje sprzed tej zmiany: uruchom ponownie `install.sh` (ALTER ROLE ustawia nowe hasło), dopiero potem `update.sh`; update odmówi z kodem 2, jeśli `compose.env` nie ma nowych kluczy. Migracja `0580` nadaje jawnie `USAGE ON SCHEMA public` dla `app_worker`.
