# Runbook: kopia zapasowa i odtwarzanie

Cele: RPO 24 h (kopia raz dziennie), RTO 4 h (mierzone przez `restore-test.sh`).
Skrypty: `infra/ops/backup.sh`, `backup-offsite.sh`, `backup-run.sh`, `restore-test.sh`, `restore-drill.sh`, `kek-export.sh`, `kek-restore.sh`, `night-guard.sh`.

## Zasady

- Cisza nocna serwer testowy: 19:00-06:55 czasu Europe/Warsaw. Każdy skrypt woła `night-guard.sh` i kończy się kodem 75, jeśli jest cisza. Czas liczony jawnie z `TZ=Europe/Warsaw`, niezależnie od strefy procesu. Zwykły `date` w cronie kontenera jest w UTC.
- Nie ma flagi obejścia. Zadania odkładamy do 06:55.
- Sekrety nigdy w repo: `KEYS_FILE` (SecretStore z KEK) i klucz prywatny age leżą poza repo. Do katalogu kopii trafia wyłącznie szyfrogram.

## Kopia (codziennie, w dzień)

Zmienne: `DATABASE_URL`, `BACKUP_DIR`, `KEYS_FILE`, `AGE_RECIPIENT` (klucz publiczny age), opcjonalnie `RETENTION_DAYS` (30).

Przykładowy cron na serwerze testowym (godzina dzienna, np. 10:15):

    15 10 * * * cd /path/to/ai-company-os && infra/ops/backup.sh >> /var/log/acos-backup.log 2>&1

Wynik w `BACKUP_DIR`: `db-RRRR-MM-DD.dump` (`pg_dump -Fc`), `keys-RRRR-MM-DD.tar.age`, sumy `.sha256`, `counts-*.tsv` (liczności tabel) i skumulowany `shred-log.tsv`.

Klucz prywatny age trzymaj offline (inny nośnik niż `BACKUP_DIR`). Kopię `BACKUP_DIR` wysyłaj poza maszynę (rclone), ale bez klucza prywatnego.

## Uprawnienia (ACL)

Dump jest robiony BEZ `--no-acl`: GRANT/REVOKE oraz `ALTER DEFAULT PRIVILEGES` (model `app_rw`) wracają po restore. `--no-owner` zostaje, więc właścicielem jest rola wykonująca restore. Role z GRANT-ów (`app_rw`, a po wdrożeniu loginu aplikacyjnego także on) muszą istnieć PRZED `pg_restore`, inaczej restore zgłosi błędy GRANT. `backup.sh` zapisuje manifest `acl-RRRR-MM-DD.tsv` (relacl tabel), a `restore-test.sh` porównuje go z odtworzoną bazą (kod 5 przy rozbieżności).

## Harmonogram (systemd)

    sudo install -d -m 700 /etc/acos
    sudo install -m 600 infra/ops/backup.env.example /etc/acos/backup.env   # uzupełnij, poza repo
    sudo cp infra/ops/systemd/acos-*.service infra/ops/systemd/acos-*.timer /etc/systemd/system/
    sudo sed -i 's#/opt/ai-company-os#<katalog repo>#' /etc/systemd/system/acos-*.service
    sudo systemctl daemon-reload && sudo systemctl enable --now acos-backup.timer acos-restore-drill.timer

Timer kopii: codziennie 10:15 (w dzień). `backup-run.sh` = `backup.sh` + `backup-offsite.sh`; brak `OFFSITE_REMOTE` kończy się błędem, chyba że `ACOS_ALLOW_NO_OFFSITE=1`. Zamiast systemd można użyć crona: `15 10 * * * cd <repo> && infra/ops/backup-run.sh`. Każdy skrypt ma własny guard ciszy nocnej (kod 75).

Instalator (`infra/install/install.sh`, `INSTALL_TIMERS=auto|on|off`) robi to sam per instancja: jednostki `acos-backup-<nazwa>` i `acos-restore-drill-<nazwa>` ze sciezkami repo i `$INSTANCE_ROOT/<nazwa>/backup.env` (chmod 600, tworzony raz; haslo Postgresa przez `PGPASSFILE`, nie w env). Timer restore-drill jest wlaczany tylko gdy podano `ACOS_DRILL_AGE_IDENTITY`. `OFFSITE_REMOTE` w instalatorze trafia do `backup.env`; bez niego wpisywane jest `ACOS_ALLOW_NO_OFFSITE=1` z ostrzezeniem. Opcjonalny `KEK_RECIPIENTS` wykonuje jednorazowy eksport KEK. Kopia `secrets.json` z wolumenu core jest odswiezana przy kazdym uruchomieniu instalatora.

## Off-site (rclone, konfigurowalne)

`OFFSITE_REMOTE` to dowolny remote rclone (S3, SFTP, B2, ...), np. `s3acos:bucket/acos`. Poświadczenia WYŁĄCZNIE poza repo: `rclone.conf` użytkownika albo `RCLONE_CONFIG_<REMOTE>_*` w `/etc/acos/backup.env` (chmod 600). Dump jest szyfrowany age (`AGE_RECIPIENT`) przed wysłaniem; archiwum kluczy jest już szyfrogramem. Retencja zdalna: `OFFSITE_RETENTION_DAYS` (90); `shred-log.tsv` nie jest usuwany. Po wysyłce skrypt sprawdza obecność plików zdalnie (kod 4 przy braku).

## Kopia KEK (procedura)

Kopia bazy bez KEK jest bezużyteczna (crypto-shredding), a KEK leży w wolumenie `core-secrets`. `backup.sh` szyfruje plik SecretStore (`KEYS_FILE`) do `keys-*.tar.age`, ale plik jest zaszyfrowany sops+age, więc potrzebny jest też klucz prywatny SecretStore (`age_key`). Dlatego dodatkowo, RAZ po instalacji i po każdej rotacji KEK:

    docker cp <core>:/var/lib/acos/secrets.json /tmp/kek/secrets.json   # albo ścieżka wolumenu
    KEK_RECIPIENTS=age1AAA...,age1BBB... KEYS_FILE=/tmp/kek/secrets.json AGE_KEY_FILE=<age.key instancji> \
      infra/ops/kek-export.sh /safe/kek-RRRR-MM-DD.tar.age
    shred -u /tmp/kek/secrets.json

Wymagani co najmniej 2 niezależni odbiorcy (powiernicy), paczki przechowuj poza hostem i poza `BACKUP_DIR`. Sprawdzenie bez zapisu: `AGE_IDENTITY=<klucz powiernika> infra/ops/kek-restore.sh --verify-only <paczka>` (rób co kwartał). Odtworzenie: `AGE_IDENTITY=... infra/ops/kek-restore.sh <paczka> <katalog>` daje `secrets.json` i `age_key` (chmod 600; bez `FORCE=1` nie nadpisuje).

## Retencja i crypto-shredding

Archiwa kluczy starsze niż `RETENTION_DAYS` są usuwane razem z dumpami. Zniszczenie klucza osoby jest więc skuteczne logicznie od razu, a fizycznie po upływie retencji kopii (ADR-0003).
`shred-log.tsv` zawiera wyłącznie identyfikatory (bez PII) i nie podlega retencji, bo musi przeżyć kopie, w których osoba była jeszcze "żywa".

## Ćwiczenie odtwarzania z off-site (restore-drill, co tydzień)

`restore-drill.sh` pobiera najnowszą kopię z `OFFSITE_REMOTE`, sprawdza sumy, odszyfrowuje dump (`AGE_IDENTITY`) i woła `restore-test.sh` (z `REQUIRE_AUDIT_VERIFY=1`). Zapisuje metrykę `acos_restore_drill_last_success_timestamp_seconds` (`DRILL_METRICS_FILE`). Klucz prywatny age trzymaj tylko na hoście ćwiczeń. Timer: niedziela 11:30.

## Test odtwarzania (co tydzień i po każdej zmianie schematu)

Zmienne: `BACKUP_DIR`, `AGE_IDENTITY` (plik klucza prywatnego), opcjonalnie `DUMP_DATE`, `RTO_SECONDS`, `REQUIRE_AUDIT_VERIFY=1`.

    BACKUP_DIR=... AGE_IDENTITY=... infra/ops/restore-test.sh

Skrypt: sprawdza sumy i odszyfrowanie archiwum kluczy, stawia świeży kontener Postgres, robi `pg_restore --clean --if-exists`, ponownie stosuje `shred_log`, porównuje liczności tabel z `counts-*.tsv`, uruchamia `apps/core/dist/audit/verify.js` (po M0-T22) i mierzy czas.

Kody wyjścia: 0 OK, 2 konfiguracja, 3 brak pliku kluczy, 4 suma kontrolna, 5 niezgodność po odtworzeniu, 6 przekroczone RTO, 75 cisza nocna.

## Odtwarzanie produkcyjne (awaria)

1. Zatrzymaj `core` i `agent-worker`. Postgres z pustym wolumenem.
2. Odtwórz KEK: `kek-restore.sh` z paczki powiernika (patrz wyżej) albo odszyfruj `keys-*.tar.age` i umieść plik w SecretStore.
   Utwórz role z GRANT-ów (`CREATE ROLE app_rw NOLOGIN;` oraz login aplikacyjny) przed `pg_restore`.
3. `pg_restore --clean --if-exists --no-owner -d acos db-RRRR-MM-DD.dump`.
4. Zastosuj `shred_log` (dump plus `shred-log.tsv`): skrypt `infra/ops/sql/reapply-shred.sql` (wczytaj `shred-log.tsv` do tabeli tymczasowej `shred_import`). To obowiązkowe, inaczej osoba usunięta po kopii wraca czytelna.
5. Uruchom migracje, `infra/nats/apply-streams.sh`, potem usługi. Outbox wyśle niedostarczone zdarzenia (ADR-0004).
6. Zweryfikuj łańcuch audytu (`verify.js`).

## Testy skryptów

- Bez Dockera: `pnpm test:ops` (składnia, shellcheck jeśli jest, `night-guard`, `backup` z atrapami, kontrole wstępne restore).
- Z Dockerem (CI, job integration): `bash infra/ops/test/restore.int.test.sh`.

## Nowa instancja (M6-T08)

Instalacja: `INSTANCE_NAME=firma-a APP_PORT=3101 bash infra/install/install.sh`. Sekrety i klucz age laduja w `$INSTANCE_ROOT/<nazwa>/secrets` (chmod 700, poza repo); kopie ustaw na `age.pub` tej instancji. Klucz prywatny przechowuj osobno (offline). Przywracanie: ten sam restore-precheck, z projektem Compose `acos-<nazwa>`.
