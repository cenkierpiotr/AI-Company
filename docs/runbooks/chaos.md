# Chaos lekki, restore z weryfikacją audytu i obciążenie M5 (fala 45)

Plan: (dokument roboczy, poza tym repozytorium), punkty 6, 7, 8. Skrypty uruchamia kontroler na serwerze testowym, nie CI.

## Zasady wspólne
- Okno: 06:55-19:00 (Europe/Warsaw). Poza nim kod wyjścia 75 (zgodnie z `infra/ops/night-guard.sh`). Nie ma flagi obejścia.
- `flock`: jeden scenariusz naraz (`/tmp/acos-staging-chaos.lock`).
- Tylko kontenery projektu compose `acos-staging` (`acos-staging-core`, `acos-staging-nats`, `acos-staging-postgres`). Zakaz `docker network prune` i `docker system prune`.
- Kody: 0 zaliczony, 1 błąd asercji, 2 konfiguracja, 75 poza oknem.

## Pkt 6: chaos (`infra/ops/chaos/`)
| Skrypt | Zakłócenie | Asercje |
|---|---|---|
| `ksef-core-restart.sh` | restart core w trakcie biegu KSeF | brak duplikatów, brak utraty, core healthy, brak zawieszonych `pending` |
| `nats-outage.sh` | stop NATS na 60 s (`CHAOS_NATS_OUTAGE`) | jak wyżej, plus outbox opróżniony |
| `postgres-restart.sh` | restart Postgresa | jak wyżej, plus `dist/audit/verify.js` zgodny |
| `run-all.sh` | wszystkie trzy po kolei | |

Duplikat = powtórzony `idempotency_key` w `ksef_submissions` lub `ksef_number` w `ksef_export_invoices`.
Zmienne: `CHAOS_KSEF_TRIGGER` (polecenie startujące bieg KSeF, np. `docker exec acos-staging-core node dist/cli.js ksef-run`; bez niego zakładamy bieg uruchomiony wcześniej), `CHAOS_RECOVER_TIMEOUT` (180 s), `CHAOS_KSEF_WARMUP` (10 s).
Uruchomienie: `bash infra/ops/chaos/run-all.sh` (na hoście ze stagingiem, po `docker compose -p acos-staging ... up -d`).

## Pkt 7: restore i łańcuch audytu
`bash infra/ops/chaos/restore-chain.sh`: (1) `pnpm test:ops`, (2) `infra/ops/test/restore.int.test.sh` (czysta baza pg17), (3) gdy ustawione `BACKUP_DIR` i `AGE_IDENTITY`: `restore-test.sh` z `REQUIRE_AUDIT_VERIFY=1`. Raport etapu 3 trafia do `docs/reports/`. Szczegóły procedury: `docs/runbooks/backup-restore.md`. Wymaga `pnpm build`, Dockera, `age`, `psql`.

## Pkt 8: obciążenie M5 przez 1 h
`M5_DATABASE_URL=postgres://... bash infra/ops/chaos/m5-load-1h.sh`. Pętla wokół `scripts/reports/m5-synthetic-run.ts` (próbka co `M5_INTERVAL`=60 s, łącznie `M5_DURATION`=3600 s). Start najpóźniej 17:55. Wynik: `docs/reports/m5-load-1h-<data>.md` (przebiegi, GO/NO_GO/PENDING, p95 i max czasu).

## Rollback
Skrypty nie zmieniają konfiguracji; `nats-outage.sh` w razie przerwania uruchamia `docker start` NATS (trap). Po przerwaniu innych: `docker start` właściwego kontenera.
