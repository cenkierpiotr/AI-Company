# NATS: konta per usługa i ACL

Stan na 2026-12-07 (audyt gotowości produkcyjnej, P1-4). Dotąd wszystkie usługi współdzieliły jeden token (`infra/nats/nats.conf`). Ten dokument opisuje przygotowany tryb z kontami per usługa i to, co trzeba jeszcze zrobić w compose.

## Co jest gotowe (w repo)
- `infra/nats/nats.users.conf`: serwer NATS z użytkownikami `core` (pełny dostęp) i `agent-worker` (zero publish i subscribe; worker używa NATS tylko jako połączenia, heartbeat to plik, zadania z Postgresa, narzędzia przez HTTP do core). Hasła z procesu: `NATS_CORE_PASSWORD`, `NATS_WORKER_PASSWORD`.
- Klienci: `apps/core/src/bus/nats-auth.ts` (`natsAuthFromEnv`) używany w core i w `apps/agent-worker/src/main.ts`. Z `NATS_USER` + `NATS_PASSWORD_FILE` łączą się jako użytkownik z hasłem, bez `NATS_USER` zachowują się jak dotąd (wspólny token z `NATS_TOKEN_FILE`). Zmiana jest wstecznie zgodna: domyślna instalacja nie zmienia zachowania.
- Alternatywa nkeys z kontami `AGENTS`/`CORE` (`infra/nats/accounts.conf`, `gen-accounts.sh`, test `acl.int.test.sh`, M1-T04) pozostaje, ale klienci nie obsługują nkeys, więc nie jest podpięta.

## Podpięcie (zrobione 2026-12-07)
`infra/compose/docker-compose.yml` montuje `nats.users.conf`, hasła z sekretów `nats_core_password` i `nats_worker_password` (generuje `install.sh`, pliki 0600); core ma `NATS_USER=core`, worker `NATS_USER=agent-worker` z osobnym plikiem hasła (zmienne per usługa w `environment`, nie w `app.env`). Strumienie zakłada `apply-streams.sh` kontem `core`. Wspólny token zostaje tylko dla profilu `test` (`nats-test`). Sekcja poniżej to historia założeń.

## Założenia podpięcia (historia)
Pliki `infra/compose/docker-compose.yml` i `infra/install/*` należą do innej zmiany, więc tu ich nie ruszono. Aby włączyć ACL, ta zmiana musi:
1. w usłudze `nats` zamontować `../nats/nats.users.conf` jako `/etc/nats/nats.conf` i w entrypoincie ustawić `NATS_CORE_PASSWORD` i `NATS_WORKER_PASSWORD` z osobnych plików sekretów (jak dziś `NATS_TOKEN`);
2. dodać sekrety `nats_core_password` i `nats_worker_password` (generowane w `install.sh`, uprawnienia 0600, rotacja jak inne sekrety);
3. w usłudze `core` ustawić `NATS_USER=core`, `NATS_PASSWORD_FILE=/run/secrets/nats_core_password`; w `agent-worker` `NATS_USER=agent-worker`, `NATS_PASSWORD_FILE=/run/secrets/nats_worker_password`;
4. exporter (`nats-exporter`) łączy się przez port 8222 (monitoring bez uwierzytelnienia w sieci compose), więc nie wymaga konta.

## Weryfikacja po włączeniu
Test na żywo (wymaga Dockera, nie uruchamiać w ciszy nocnej): worker podłączony jako `agent-worker` próbuje `pub intent.x` i dostaje `Permissions Violation`; core publikuje bez błędu; smoke P0 (`infra/ops/smoke-p0.sh`, punkt 5) nadal widzi strumień `DLQ`.

## Ograniczenia
Hasła w trybie użytkowników są przesyłane po sieci compose bez TLS (jak dotąd token). mTLS pozostaje osobnym zadaniem.
