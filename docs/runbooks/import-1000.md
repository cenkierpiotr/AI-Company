# Runbook: produkcyjny import 1000 tożsamości agentów i zdjęć

Stan na 07.12.2026: import NIE został wykonany, bo docelowa baza produkcyjna nie istnieje (decyzja właściciela, patrz "Czego brakuje").

## Czego brakuje (blokery)

1. Brak produkcyjnej instancji ACOS na serwerze testowym. Istnieje tylko `acos-staging-*` (core, agent-worker, nats, postgres), wszystkie `Exited` od ok. 41 h. Staging jest izolowany i nie jest produkcją. Na maszynie roboczej (środowisko robocze) brak demona Docker.
2. Brak potwierdzonej decyzji: gdzie ma być produkcja (serwer testowy przez `infra/install`, czy inny host) oraz zgody na uruchomienie `install.sh`.
3. serwer testowy: load średni ok. 18 (próg 8), więc ciężkie procesy czekają.
4. Brak w ścieżce produkcyjnej: `SECRETS_FILE`, `SECRETS_AGE_RECIPIENT`, `SECRETS_AGE_KEY_FILE`, `POSTGRES_PASSWORD_FILE`, `ACOS_PHOTO_ASSET_DIR` (katalog serwowany przez core). Sekrety wyłącznie poza repo.

## Wejścia

- Zdjęcia: `<katalog-zdjec>` (1000 plików), manifest `photos-manifest.json` obok (kopia na GDrive). Nie commitować.
- Weryfikacja wcześniejsza (baza testowa serwera testowego, 06.12): seed 1000 w 23 s, import 1000, `ready` 1000, zgodność płci 1000/1000.

## Warunki wstępne

- Dzień (06:55-19:00 Europe/Warsaw), `uptime` load <= 8, żaden inny ciężki proces.
- Baza zmigrowana do `0451_revoke_module_table_privileges.sql`, kod z gałęzi `main`.
- Core zbudowany: `pnpm --filter @acos/core build`.

## Kroki

1. Backup: `infra/ops/backup.sh` (zmienne: `DATABASE_URL`, `BACKUP_DIR`, `KEYS_FILE`, `AGE_RECIPIENT`). Zapisz nazwę dumpa i `counts-*.tsv`. Sprawdź sumę `.sha256`.
2. Licznik przed: `SELECT count(*) FROM agent_identities; SELECT count(*) FROM agent_photos;` (oczekiwane 0 lub znane N).
3. Dry-run: `pnpm --filter @acos/core identities:seed -- --count 1000 --dry-run`
4. Seed: `pnpm --filter @acos/core identities:seed -- --count 1000 --genders-out genders.json` (idempotentny; env: `POSTGRES_HOST`, `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD_FILE`, `SECRETS_FILE`, `SECRETS_AGE_RECIPIENT`, `SECRETS_AGE_KEY_FILE`). `genders.json` trzymaj poza gitem.
5. Import: `pnpm --filter @acos/core photos:import -- --manifest <photos-manifest.json> --photos <katalog-zdjec> --genders genders.json --report raport.json` (z `ACOS_PHOTO_ASSET_DIR` i `DATABASE_URL`). Idempotentny, można ponowić.

## Weryfikacja

- `agent_identities` = 1000, `agent_photos` status `ready` = 1000, brak `missing_file` w `raport.json`.
- Brak duplikatów: `SELECT identity_id, count(*) FROM agent_photos GROUP BY 1 HAVING count(*)>1;` oraz unikalne `sha256`/`asset_ref` (0 wierszy).
- Zgodność płci: porównanie `genders.json` z płcią zdjęcia w manifeście (oczekiwane 1000/1000).
- Etykieta AI: wszystkie wpisy z `ai_generated`; `curl -I /api/v1/identity-photos/<id>/image` z sesją approver zwraca 200 i nagłówek `x-ai-generated: ai_generated`.
- Pliki: `ls $ACOS_PHOTO_ASSET_DIR/agents | wc -l` = 1000.
- Raport zapisz do (dokument roboczy, poza tym repozytorium) (bez PII i sekretów).

## Rollback

1. Zatrzymaj `core` i `agent-worker`.
2. Przywróć dump zgodnie z `docs/runbooks/backup-restore.md` ("Odtwarzanie produkcyjne"): `pg_restore --clean --if-exists --no-owner`, obowiązkowo `infra/ops/sql/reapply-shred.sql`.
3. Usuń skopiowane pliki: `rm -f $ACOS_PHOTO_ASSET_DIR/agents/p????.jpg` (tylko ten katalog).
4. Uruchom usługi, sprawdź liczniki z `counts-*.tsv`.

## Zakazy

Brak `docker network prune`, brak ruchu w cudzych kontenerach, brak sekretów w gicie i czacie.
