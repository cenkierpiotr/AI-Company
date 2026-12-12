# Runbook: odtwarzanie po awarii (DR)

Cele: **RPO 24 h** (kopia raz dziennie, w dzień), **RTO 4 h** (mierzone przez `infra/ops/restore-test.sh`). Szczegóły kopii i odtwarzania lokalnego: `docs/runbooks/backup-restore.md`. Cisza nocna serwera testowego 19:00-06:55 (Europe/Warsaw): skrypty kończą się kodem 75, nie ma obejścia, zadania DR wykonujemy w oknie dziennym, chyba że właściciel zdecyduje inaczej.

## Zakres scenariuszy

| Scenariusz | Działanie |
| :--- | :--- |
| Awaria kontenera `core` lub `agent-worker` | `docker compose ... up -d --wait`, bez odtwarzania danych. |
| Uszkodzony wolumen Postgres | Odtworzenie z kopii na tym samym hoście (sekcja "Odtwarzanie"). |
| Utrata całego hosta | Odtworzenie na nowym hoście z kopii poza hostem (sekcja "Nowy host"). |
| Utrata klucza prywatnego age | Kopii kluczy KEK nie da się odszyfrować, a dane zaszyfrowane kopertowo są nieodczytelne. Dlatego klucz trzymamy offline w co najmniej dwóch miejscach. |

## Kopia poza hostem (obowiązkowa)

Kopia tylko na hoście produkcyjnym nie jest kopią DR. Do `BACKUP_DIR` trafia wyłącznie szyfrogram (age), więc można go bezpiecznie wysyłać dalej:

    rclone sync "$BACKUP_DIR" remote:acos-backups/<instancja> --exclude 'tmp/**'

Zasady:
- Wysyłka po udanym `backup.sh` w tym samym wywołaniu crona, w oknie dziennym. Skrypt owijający MUSI wołać `infra/ops/night-guard.sh` (kod 75 = cisza) i używać `flock`, żeby dwie wysyłki się nie nakładały.
- `rclone sync` dużych katalogów bez guardu godzinowego obciąża serwera testowego w nocy; dotyczy też wolumenu blobów (`MINIO_ALIAS`).
- Klucz prywatny age NIE trafia do tego samego miejsca co kopie. Trzymaj go offline (np. dwa nośniki w osobnych lokalizacjach).
- Po wysyłce zapisz znacznik: `BACKUP_METRICS_FILE` (patrz `infra/ops/backup.sh`) zasila alert `BackupStale` (starsza niż 26 h) w `infra/prometheus/rules/acos-core.yml`.

## Harmonogram weryfikacji

- Co tydzień i po każdej zmianie schematu: `restore-test.sh` na kopii (sprawdza sumy, odszyfrowanie, `pg_restore`, liczności, łańcuch audytu, mierzy RTO).
- Co kwartał: pełne ćwiczenie DR na czystym hoście według sekcji "Nowy host"; zapisz czas całkowity i porównaj z RTO 4 h.
- Wynik każdego ćwiczenia: wpis w `.ai/LOG.md` (czas, kopia, uwagi).

## Odtwarzanie na tym samym hoście

Patrz `backup-restore.md`, sekcja "Odtwarzanie produkcyjne (awaria)": zatrzymaj `core` i `agent-worker`, przywróć klucze do SecretStore, `pg_restore --clean --if-exists --no-owner`, **obowiązkowo** `infra/ops/sql/reapply-shred.sql` (inaczej usunięta osoba wraca czytelna), migracje, strumienie NATS, usługi, weryfikacja audytu.

## Nowy host (utrata hosta)

Budżet czasu (RTO 4 h): przygotowanie hosta 1 h, pobranie i weryfikacja kopii 30 min, odtworzenie bazy i kluczy 1 h, migracje, NATS i start 30 min, weryfikacja 1 h.

1. Przygotuj host (Docker, Compose, repo na tagu wdrożonej wersji). Nie kopiuj starych kontenerów ani sieci.
2. Pobierz kopię: `rclone copy remote:acos-backups/<instancja> "$BACKUP_DIR"`; sprawdź sumy: `( cd "$BACKUP_DIR" && sha256sum -c db-RRRR-MM-DD.dump.sha256 keys-RRRR-MM-DD.tar.age.sha256 )`.
3. Zainstaluj instancję: `INSTANCE_NAME=<nazwa> APP_PORT=<port> bash infra/install/install.sh`. Instalator wygeneruje nowe sekrety i klucz age; w kroku odtwarzania podmień je na odtworzone (klucz prywatny z nośnika offline, plik kluczy KEK z archiwum).
4. Zatrzymaj `core` i `agent-worker`; odszyfruj `keys-*.tar.age` kluczem prywatnym i umieść plik w SecretStore (`SECRETS_FILE`).
5. `pg_restore --clean --if-exists --no-owner -d acos db-RRRR-MM-DD.dump`.
6. Zastosuj `shred_log` (`reapply-shred.sql` z `shred-log.tsv`).
7. Migracje: `docker compose ... exec -T core node packages/db/dist/cli.js`; strumienie NATS: `infra/nats/apply-streams.sh`.
8. Uruchom usługi; outbox ponowi niedostarczone zdarzenia (ADR-0004, NATS nie jest źródłem prawdy).
9. Zweryfikuj: `GET /healthz`, łańcuch audytu (`apps/core/dist/audit/verify.js`), liczności tabel względem `counts-*.tsv`, brak alertów `CoreDown`, `DlqMessagesPending`.
10. Flagi modułowe `*_ENABLED` i tryby (`MAIL_MODE`, `ACOS_TELEPHONY_MODE`) ustaw ponownie wg `docs/operator/zmienne-srodowiskowe.md`; domyślnie wszystko jest wyłączone, a poczta i telefonia w trybie `draft`. Nie włączaj trybów realnych bez decyzji właściciela.
11. Zapisz czas całkowity (RTO) i utratę danych (RPO = wiek użytej kopii) w `.ai/LOG.md`.

## Po incydencie

- Zdarzenia po stanie kopii (do 24 h) mogą wymagać ręcznego odtworzenia (poczta, zatwierdzenia). Porównaj z logami kanałów i kolejką zewnętrzną (KSeF, ERP) według `docs/runbooks/ksef-erp.md`.
- Dokumentacja incydentu: przyczyna, czas wykrycia, czas odtworzenia, działania naprawcze.

## Otwarte ograniczenia

- Off-site i cykliczne ćwiczenie odtwarzania są w repo (`backup-offsite.sh`, `restore-drill.sh`, timery systemd w `infra/ops/systemd/`), ale timery trzeba zainstalować na hoście (patrz `backup-restore.md`).
- Raz uruchomione ćwiczenie na prawdziwym Dockerze i prawdziwym off-site nie było wykonane w repo (skrypty testowane atrapami).
- Brak migracji w dół: odwrócenie schematu tylko przez restore.
