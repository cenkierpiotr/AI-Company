# Staging na serwerze testowym (R-18)

Izolowany staging ACOS: osobny projekt compose `acos-staging`, wolumeny `acos-staging-*`, siec `acos-staging-net`, limity CPU i pamieci nizsze niz produkcyjne. Kod gotowy; uruchomienie wymaga decyzji wlasciciela.

## Przygotowanie
1. Skopiuj `.env.staging.example` do `.env.staging` (poza gitem) i uzupelnij.
2. Utworz pliki sekretow poza repo (chmod 600) i wpisz ich sciezki w `.env.staging`.
3. Wybierz wolny port (`ss -ltn | grep :13000`) i adres bindu: `127.0.0.1` lub adres VPN. Nigdy `0.0.0.0`.
4. Ustaw `REGRESSION_LLM_URL`, `LLM_BUDGET_*`, `MINIO_*`. Wewnatrz sieci docker dziala `ACOS_ALLOW_HTTP_INTERNAL=1` (http bez TLS tylko do czasu mTLS z F-13).

## Walidacja bez startu
`docker compose -p acos-staging --env-file .env.staging -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.staging.yml --profile core --profile docs config -q`

## Start
`scripts/staging-up.sh` sprawdza: cisze nocna 19:00-06:55 (Europe/Warsaw, kod 75), load (domyslnie max 4.0, kod 76), flock (kod 77), potem `nice -n 15 docker compose up -d --build --wait`. Uruchamiaj tylko w dzien i gdy nie dziala inny ciezki proces.

## Smoke
`scripts/staging-smoke.sh`: health (`/healthz`), migracje (`schema_migrations` niepuste), e2e (trasa admin bez tokenu zwraca 401).

## Stop i sprzatanie
`docker compose -p acos-staging -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.staging.yml down` (dane zostaja). Dodanie `-v` kasuje wolumeny stagingu. Restart policy to `no`: po restarcie serwera testowego staging sam nie wstaje.

## Uwagi
- Staging nie dotyka produkcji ani jej wolumenow (nazwy jawne, `pgdata`/`natsdata`/`minio-data` z bazy zresetowane).
- Przed nocna cisza zatrzymaj staging, jesli nie jest potrzebny.

## Wynik uruchomienia D-05 (2.12.2026)
Uruchomione w dzien (ok. 12:00-12:15), `STAGING_MAX_LOAD=1000` za wyrazna zgoda wlasciciela (load serwera testowego 15-38), `nice -n 15`, Omnius nietkniety. Smoke zaliczony: healthz ok, 82 migracje (do 0153), trasa admin bez tokenu daje 401. Po tescie staging zatrzymany (`down`, wolumeny zostaja), kontenery testowe usuniete.

Napotkane problemy i poprawki w repo:
- `apps/core/Dockerfile`: `node:24-alpine` ma Python 3.14, a spacy 3.8.7 go nie wspiera, wiec obraz przypiety do `node:24-alpine3.22` (Python 3.12). Dodane `sops` i `age` (core wymaga `SopsAgeSecretStore`) oraz katalog `/var/lib/acos`.
- `apps/core/package.json` i lockfile: `@acos/storage` przeniesiony z devDependencies do dependencies (core importuje go w runtime, kontener padal na ERR_MODULE_NOT_FOUND).
- `docker-compose.staging.yml`: dodane `SECRETS_FILE`, `SECRETS_AGE_RECIPIENT`, sekret `age_key` (`AGE_KEY_FILE` w `.env.staging`), wolumen `acos-staging-core-secrets`, zmienne `REGRESSION_LLM_*` i `extra_hosts` (host.docker.internal).
- Obraz `minio/minio` z pinem nie daje sie pobrac (Docker Hub: access denied, quay: 401). `STAGING_WITH_MINIO=0` pomija profil docs, a magazyn blobow dziala w pamieci kontenera (dokumenty znikaja po restarcie). Rozwiazane w E-01 (fala 28), patrz nizej.
- Migracje nie sa uruchamiane przez core: przed startem trzeba je zaaplikowac, np. `docker run --rm --network acos-staging-net -e DATABASE_URL=... --entrypoint node acos-staging-core node_modules/@acos/db/dist/cli.js`. Tak samo strumienie NATS (`infra/nats/apply-streams.sh`, w nats-box z `apk add bash jq`). Na serwerze testowym `max_bytes` strumieni obnizone do 256 MB, bo limit JetStream to 2 GB (suma domyslnych limitow jest wieksza).
- LLM: codiX2 mial wyczerpany dzienny limit (429), wiec `REGRESSION_LLM_URL` wskazuje lokalny Ollama na serwerze testowym (`qwen3.5:4b`, `http://host.docker.internal:11434/v1/chat/completions`, `REGRESSION_LLM_ALLOW_HTTP=1`, `ALLOWED_HOSTS=host.docker.internal`). `LLM_BUDGET_*` niskie (20k tokenow dziennie, 0,5 PLN). Wartosci sekretow tylko w `.ai/LOCAL.md` i `.env.staging` na serwerze testowym.

### test:int (migracja 0153)
pgvector pg17 na porcie 55432, nats 54222 ze strumieniami z `streams.json`, `--no-file-parallelism`, po stagingu. Wynik: 34 z 35 plikow zielone, 2 pominiete (116 testow, 8 pominietych). Jedyny czerwony plik (`worker.int`) to artefakt srodowiska (brak migracji w glownej bazie testowej); po migracji `acos_test` worker i audit-chain zielone (9/9). Migracja 0153 przeszla na czystej bazie i w stagingu.

## Magazyn S3 na stagingu (E-01, fala 28)
Zamiast `minio/minio` staging uzywa SeaweedFS (`chrislusf/seaweedfs:4.56`, pobieranie z Docker Huba sprawdzone na serwerze testowym; `quay.io/minio/minio` daje 401, `ghcr.io/minio/minio` denied; `dxflrs/garage` tez sie pobiera, ale wymaga konfiguracji i layoutu). Usluga nadal nazywa sie `minio`, wiec `MINIO_ENDPOINT=http://minio:9000` bez zmian. Klucze to `MINIO_ACCESS_KEY` i `MINIO_SECRET_KEY` z `.env.staging` (te same dla magazynu i core). Obraz mozna zmienic przez `STAGING_S3_IMAGE`.
- Po pierwszym starcie utworz bucket (raz): `docker run --rm --network acos-staging-net -e AWS_ACCESS_KEY_ID=... -e AWS_SECRET_ACCESS_KEY=... amazon/aws-cli --endpoint-url http://minio:9000 s3 mb s3://acos-staging` albo CreateBucket przez SDK.
- Test adaptera (put/get/stat/replaceMetadata/list/remove przez `createMinioObjectClient` z obrazu core) przeszedl na serwerze testowym 2.12.2026; kontener i siec testowe usuniete.
- Wolumen `acos-staging-minio-data` jest nowy dla SeaweedFS (dane starego MinIO nie istnialy, bo nigdy nie wstal).

## Wynik G-03 (fala 30, 2.12.2026)
### Pominiete testy w test:int (wyjasnienie)
- `packages/db/test/ai-roles-grants.int.test.ts`: `describe.skipIf(!TEST_DATABASE_URL)`. Blad srodowiska, nie kodu: wiekszosc testow int czyta `ACOS_TEST_DATABASE_URL`, ten plik `TEST_DATABASE_URL`. Na serwerze testowym ustawiaj OBIE zmienne na ten sam URL (4 testy przechodza).
- `apps/core/test/procedures/sop-proposals-pg.int.test.ts`: byl pustym placeholderem `describe.skip` (1 test). Zastapiony realnymi testami na migracji 0133 (draft -> accepted tylko raz, CHECK evidence.event_ids, CHECK decydent czlowiek); 4 testy.
- `worker.int` wymaga `ACOS_TEST_DATABASE_URL` z migracjami (`pnpm --filter @acos/db migrate`), wtedy zielony.
- `packages/crypto/test/secret-store.test.ts` (`skipIf` brak `age-keygen`/`sops`) jest w projekcie unit, nie int; poza zakresem.
### test:int na serwerze testowym
pgvector pg16 (55432) + `nats:2 -js` (54222), strumienie z `streams.json`, migracje do 0153, `--no-file-parallelism`, `nice -n 15`. Wynik: 35 z 35 plikow zielone, 127 testow zielonych, 0 pominietych.
### Staging z SeaweedFS
`staging-up.sh` (STAGING_MAX_LOAD=1000, load serwera testowego 16 zignorowany, dzien ok. 16:46, nice 15) wstal z profilem docs: postgres, nats, minio (SeaweedFS), core, agent-worker, wszystkie healthy. W `.env.staging` na serwerze testowym trzeba ustawic `MINIO_ACCESS_KEY` i `MINIO_SECRET_KEY` (bez nich compose konczy bledem). Smoke zaliczony: healthz ok, 82 migracje, admin bez tokenu 401. Bucket `acos-staging` istnieje w SeaweedFS i jest dostepny przez aws-cli. Po tescie `down` (wolumeny zostaja), kontenery testowe i katalog roboczy usuniete.

### test:int eksportu KSeF (migracja 0154, I-01, 2.12.2026)
serwer testowy, ok. 18:38-18:41 (przed cisza nocna), `nice -n 15`, jeden proces, paczka tar bez node_modules/dist/.git, pgvector pg16 na 55432 (`ACOS_TEST_DATABASE_URL`, `TEST_DATABASE_URL`), nats:2 -js na 54222, `pnpm --filter @acos/db migrate` (82 migracje do 0154), `--no-file-parallelism`. Uruchomiony plik `apps/core/test/p2p/ksef-export.int.test.ts`: 6 z 6 zielonych (idempotencja po numerze KSeF, blokada rownoleglego biegu z 3 instancji, blokada trwajacego biegu, odzysk po porzuconym biegu >2 h, zakres przyrostowy z HWM i zakladka). Pelny test:int calej paczki nie byl w zakresie I-01 (J-02). Kontenery i /tmp po tescie usuniete.

Blad znaleziony i naprawiony w `ksef-export`: kontrola `hasRunningSince` i `startRun` byly dwoma osobnymi krokami (wyscig dwoch instancji), a porzucony bieg zostawal na zawsze w stanie `running`. Teraz `tryStartRun` robi to atomowo (`INSERT ... WHERE NOT EXISTS` z `pg_try_advisory_xact_lock`) i zamyka porzucone biegi jako `failed/ABANDONED`.

### J-02: pelny test:int i staging po fali 35 (3.12.2026, 06:56-07:12)
serwer testowy po 06:55, `nice`, jeden proces naraz, kod z main (ef0ee74). pgvector pg16 (55432), `nats:2 -js` (54222), migracje do 0156 (85 plikow), `--no-file-parallelism`. Wynik: 36 z 36 plikow zielone, 133 testy zielone.
Pulapki: (1) trzeba `pnpm build` przed migracja (`packages/db/dist/cli.js`); (2) bez strumieni JetStream z `streams.json` pada `evt-task-step.int` (NatsError TIMEOUT), strumienie zalozyc skryptem Node (brak `nats` CLI na serwerze testowym); (3) compose wymaga teraz `ACOS_PHONE_LOOKUP_KEY` w `.env.staging` (losowy sekret, `openssl rand -hex 32`).
Staging z SeaweedFS: `staging-up.sh` + `staging-smoke.sh` zaliczone (core, agent-worker, postgres, nats, minio healthy; healthz ok; admin bez tokenu 401). Staging nie ma auto-migracji: baza stala na 0153, migracje 0154-0156 dolozone recznie przez psql (bez wpisow w `schema_migrations`, wiec smoke nadal liczy 82; staging jednorazowy). Po tescie `down` (wolumeny zostaja), kontenery testowe i /tmp usuniete.
