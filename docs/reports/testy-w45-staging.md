# Testy fali 45 na stagingu serwera testowego (pkt 1, 2, 6, 7 planu)

Data: 5.12.2026, 08:00-08:45 (Europe/Warsaw), kod z main (5327649) plus poprawki z tej gałęzi. `STAGING_MAX_LOAD=1000` (zgoda właściciela, load serwera testowego 10-30), `STAGING_WITH_MINIO=0`, `nice -n 15`, jeden ciężki proces naraz, zdalnie `setsid nohup` z logiem w /tmp. Po testach `down` (wolumeny zostają), katalog roboczy i /tmp usunięte. Pkt 2 (`pnpm test:e2e`) nie był w zakresie tego biegu.

## Wynik
| Test | Wynik |
|---|---|
| Pkt 1 smoke (`staging-smoke.sh`) | zaliczony: healthz ok, 88 migracji (0000-0159), admin bez tokenu 401 |
| Chaos ksef-core-restart | zaliczony |
| Chaos nats-outage (60 s) | zaliczony (po poprawkach, patrz niżej) |
| Chaos postgres-restart | zaliczony (po poprawkach) |
| Pkt 7 restore-chain: test:ops, restore.int, restore-test na kopii stagingu | zaliczony, łańcuch audytu zgodny, RTO 11 s, liczności tabel zgodne |

Uwaga do kryterium planu: plan zakłada 89 migracji, w repo jest 88 plików (0000-0159, z lukami numeracji), wszystkie zastosowane.

## Przebieg
- Stan wyjściowy: na serwerze testowym istniały `~/acos-staging-src`, `.env.staging`, sekrety i wolumeny po D-05/J-02. Sekrety i `.env.staging` użyte ponownie (poza repo, chmod 600, wartości nietknięte). Wolumeny `acos-staging-pgdata` i `acos-staging-natsdata` skasowane, żeby migracje 0000-0159 poszły na czystej bazie.
- Migracje: `node_modules/@acos/db/dist/cli.js` w obrazie core, strumienie NATS przez nats-box z `max_bytes` 256 MB (limit JetStream 2 GB na serwerze testowym).
- LLM: lokalny Ollama `qwen3.5:4b` (wg runbooka), MinIO wyłączony.
- Chaos bez `CHAOS_KSEF_TRIGGER` (core nie ma polecenia `ksef-run`), więc scenariusze nie miały aktywnego biegu KSeF: asercje duplikatów i utraty sprawdzają pustą tabelę (0 zgłoszeń). Realny bieg KSeF pod chaosem zostaje do zrobienia po dodaniu wyzwalacza.
- Restore: etap 3 na kopii bazy stagingu (backup.sh, klucz age z age-keygen, plik kluczy losowy, wszystko w /tmp serwera testowego, usunięte). Staging prawie pusty (shred_log 0, PII 0), więc weryfikacja audytu jest formalnie zgodna, ale na małym łańcuchu.

## Błędy znalezione i naprawione (minimalnie)
1. Pierwszy chaos: po `nats-outage` core zostawał z `nats: fail` (domyślnie 10 prób co 2 s, po 20 s klient NATS zamykał się na stałe), a po restarcie Postgresa `pool` bez handlera `error` dawał `uncaughtException` (core i agent-worker). Poprawka: `maxReconnectAttempts: -1` i `pool.on('error')` w `apps/core/src/index.ts` i `apps/agent-worker/src/main.ts`. Drugi bieg chaosu zielony.
2. `infra/ops/chaos/lib.sh`: `assert_resumed` ufał stanowi healthcheck Dockera, który opóźnia się (20 prób co 5 s), więc `nats-outage` przeszedł fałszywie zielono przy zerwanym NATS. Dodane bezpośrednie sprawdzenie `/healthz` w core.
3. `infra/ops/chaos/nats-outage.sh`: asercja outboxu szukała kolumny `published_at`, której nie ma (`status`/`sent_at`), więc była po cichu pomijana. Teraz liczy `approved` bez `sent_at` starsze niż 10 min.
4. `infra/ops/test/restore.int.test.sh` i `infra/ops/restore-test.sh`: `pg_isready` odpowiada już na tymczasowym serwerze inicjalizacji obrazu postgres, co dawało `ECONNRESET` przy migracjach. Teraz czekają na drugi komunikat gotowości w logu.
5. `apps/core/src/audit/verify.ts` (CLI): `restore-test.sh` przekazywał `DATABASE_URL`, a CLI wymagało `POSTGRES_HOST` itd. (weryfikacja audytu padała). CLI akceptuje teraz `DATABASE_URL` z pierwszeństwem.

## Pułapki środowiska (bez zmian w repo)
- Paczka tar musi pomijać `*.tsbuildinfo` (composite): bez tego `tsc` w Dockerfile uznaje projekt za zbudowany i nie emituje `dist` (błąd `Cannot find module '@acos/contracts'`).
- Na serwerze testowym brak `age`/`age-keygen`: binarki z obrazu core są linkowane z musl, więc użyto oficjalnego wydania age 1.2.1 w /tmp (usunięte). Brak shellcheck (test pominięty).
- Obraz core po restarcie bez migracji jest `unhealthy`: migracje i strumienie trzeba założyć ręcznie przed `up --wait` (jak w runbooku).
