# ADR-0009: Kotwiczenie łańcucha audytu poza Postgresem

- Status: przyjęty
- Data: 2026-11-30

## Kontekst

Model zagrożeń: administrator bazy przepisuje cały łańcuch audytu od zera. Łańcuch hashy w `audit_log` jest wtedy spójny wewnętrznie, ale inny niż pierwotny, więc sama weryfikacja łańcucha tego nie wykryje. Potrzebujemy dowodu istnienia głowy łańcucha poza kontrolą administratora bazy, taniego, działającego bez sieci publicznej i bez PII.

## Decyzja

Dwuwarstwowo.

1. Warstwa podstawowa: lokalny magazyn WORM. Plik JSONL append-only (`chattr +a`) w katalogu `AUDIT_WORM_DIR`. Każdy rekord zawiera `seq`, `chain_head_hash`, `anchored_at` oraz hash poprzedniego rekordu (łańcuch rekordów), plus kopia na drugim hoście przez `rclone --immutable`. Działa bez sieci publicznej i bez PII: zapisujemy tylko hash głowy.
2. Warstwa opcjonalna: OpenTimestamps jako kotwiczenie zewnętrzne raz dziennie. Publiczny dowód istnienia, wysyłany jest wyłącznie hash.

Zadanie cykliczne co godzinę zapisuje głowę do WORM, tylko poza ciszą nocną instancji (19:00-06:55 Europe/Warsaw, godzina liczona jawnie w strefie z ustawień, nie w strefie procesu).

Egress (OTS, kopia na drugi host) to kolejka kotwic w tabeli `audit_anchors` (status `pending`/`confirmed`), wysyłka po 06:55. Brak sieci nie blokuje audytu ani dopisywania.

Weryfikacja: `verify --with-anchors` sprawdza łańcuch, a potem dla każdej kotwicy z WORM sprawdza, czy `entry_hash` wpisu o danym `seq` równa się `chain_head_hash`. Różnica albo łańcuch krótszy niż kotwica to naruszenie.

## Konsekwencje

- Ochrona obejmuje wpisy do ostatniej kotwicy, okno do 1 h bez ochrony.
- Wymagany jest operator z uprawnieniem `chattr`.
- Katalog WORM musi być poza kontrolą administratora bazy.
- Konieczna rotacja kopii na drugi host.
- OTS nie kosztuje i nie wymaga zaufanego dostawcy.
- Migracja tabeli `audit_anchors`: `0011_anchors.sql` (plan zakładał numer 0105, następny wolny po 0009 to 0010).
