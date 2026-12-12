# Runbook: kotwiczenie łańcucha audytu

Kotwice (`anchors.jsonl`) potwierdzają głowę łańcucha audytu w katalogu WORM, poza kontrolą administratora bazy (ADR-0009). Ten runbook opisuje zasady, weryfikację ręczną, kopię na drugi host oraz odtworzenie po restorze bazy.

## Zasady

- Cisza nocna obowiązuje 19:00-06:55 Europe/Warsaw, kotwice zapisujemy wyłącznie poza ciszą.
- Egress (OTS, rclone) uruchamiamy dopiero po 06:55.
- Godzinę liczymy z `TZ=Europe/Warsaw`, nigdy ze strefy procesu.
- Katalog WORM wskazuje `AUDIT_WORM_DIR`, plik kotwic to `anchors.jsonl`.
- W trybie produkcyjnym (`NODE_ENV=production`) `AUDIT_WORM_DIR` jest WYMAGANE: core odmawia startu bez niego (`WormRequiredError`). Świadomy wyjątek: `ACOS_ALLOW_NO_WORM=1` (ostrzeżenie w logu przy każdym starcie, do udokumentowania w rejestrze ryzyk).
- Na pliku ustawiamy `sudo chattr +a`, dopisywanie tylko przez append.
- Katalog WORM leży poza kontrolą administratora bazy.

## Weryfikacja ręczna

    export TZ=Europe/Warsaw
    export AUDIT_WORM_DIR=/srv/audit-worm
    export POSTGRES_HOST=db.internal
    export POSTGRES_USER=audit_verify
    export POSTGRES_DB=acos
    export POSTGRES_PASSWORD_FILE=/run/secrets/audit_verify_pgpass
    node apps/core/dist/audit/verify.js --with-anchors

Kody wyjścia: `0` łańcuch spójny, `1` naruszenie, `2` błąd wykonania. Wynik jest drukowany jako JSON, zachowaj go w zgłoszeniu.

Przy kodzie `1` czytaj pola `anchor_seq` i `reason`: `anchor_seq` wskazuje kotwicę, przy której wykryto rozjazd, `reason` opisuje rodzaj niezgodności (brak wpisu albo inny `entry_hash`).

## Kopia na drugi host

    export TZ=Europe/Warsaw
    export AUDIT_WORM_DIR=/srv/audit-worm
    rclone copy "$AUDIT_WORM_DIR" remote:acos-audit-anchors --immutable

Wpis w cronie w godzinach dziennych, po 06:55, np. 10:30:

    30 10 * * * TZ=Europe/Warsaw AUDIT_WORM_DIR=/srv/audit-worm rclone copy "$AUDIT_WORM_DIR" remote:acos-audit-anchors --immutable

## Odtworzenie z backupu

Po restorze bazy według `docs/runbooks/backup-restore.md` uruchom weryfikację z kotwicami.

- Łańcuch krótszy niż ostatnia kotwica: baza pochodzi sprzed kotwicy, to utrata wpisów, nie manipulacja. Odnotuj to w zgłoszeniu i podaj `anchor_seq` ostatniej kotwicy.
- Niezgodność `entry_hash`: uznaj incydent bezpieczeństwa, eskaluj i nie nadpisuj katalogu WORM.

Kolejka kotwic:

    psql -c "SELECT status, count(*) FROM audit_anchors GROUP BY 1;"

Status `pending` po dłuższej awarii sieci jest normalny, OTS nadrobi zaległości po przywróceniu łączności.

## Rotacja pliku WORM

Pliku nie edytujemy. Nowy plik tworzymy tylko ręcznie: zamknij bieżący `anchors.jsonl`, utwórz nowy z kontynuacją hasha od ostatniego rekordu (`prevRecordHash` = `recordHash` ostatniego wpisu), ustaw `sudo chattr +a` na nowym pliku i wykonaj weryfikację z kotwicami.
