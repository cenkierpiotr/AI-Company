# Pomiary pojemnosci

Tabela jest uzupelniana przez `infra/ops/measure.sh`. Dane wejsciowe do progow z ADR-0016.

## Limity i pojemnosc systemu (single-tenant)

Dokument opisuje realne limity i domyslne wartosci dla jednej instancji (4 kontenery profilu
`core`: postgres, nats, core, agent-worker) na CPU, bez GPU. Kazda wartosc ma wskazane
zrodlo w kodzie; parametry niezdefiniowane w kodzie sa oznaczone jako "brak limitu w kodzie".

## Tabela limitow

| Komponent | Parametr | Wartosc domyslna | Zrodlo | Jak zmienic (env) |
|---|---|---|---|---|
| Postgres | limit CPU / RAM kontenera | 1.0 CPU / 1 g | `infra/compose/docker-compose.yml` | `cpus` / `mem_limit` w compose (bez env) |
| NATS | limit CPU / RAM kontenera | 0.5 CPU / 512 m | `infra/compose/docker-compose.yml` | `cpus` / `mem_limit` w compose (bez env) |
| core | limit CPU / RAM kontenera | 1.0 CPU / 768 m | `infra/compose/docker-compose.yml` | `cpus` / `mem_limit` w compose (bez env) |
| agent-worker | limit CPU / RAM kontenera | 1.0 CPU / 768 m | `infra/compose/docker-compose.yml` | `cpus` / `mem_limit` w compose (bez env) |
| Minio (profil docs) | limit CPU / RAM kontenera | 0.5 CPU / 512 m | `infra/compose/docker-compose.yml` | `cpus` / `mem_limit` w compose (bez env) |
| Postgres (core) | maksymalna liczba agentow (workerow) | brak limitu w kodzie; 1 kontener = 1 agent (`AGENT_ID`) | `infra/compose/docker-compose.yml`, `apps/agent-worker/src/main.ts` | dodanie kontenera z nowym `AGENT_ID` (scale w compose, bez env) |
| Postgres (core) | rozmiar poola polaczen | `max: 5` | `apps/core/src/index.ts` | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Postgres (agent-worker) | rozmiar poola polaczen | `max: 3` | `apps/agent-worker/src/main.ts` | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Postgres (@acos/db) | rozmiar poola polaczen | `max: 5` | `packages/db/src/client.ts` | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| NATS JetStream | maks. magazyn pamieciowy | 128 MB | `infra/nats/nats.conf` | edycja `max_mem_store` w `nats.conf` (bez env) |
| NATS JetStream | maks. magazyn plikowy | 2 GB | `infra/nats/nats.conf` | edycja `max_file_store` w `nats.conf` (bez env) |
| Strumien EVT | wiek / rozmiar | 30 dni / 2 GB, dedup 120 s | `infra/nats/streams.json` | edycja `streams.json` (bez env) |
| Strumien CMD | wiek / rozmiar | 7 dni / 1 GB | `infra/nats/streams.json` | edycja `streams.json` (bez env) |
| Strumien INTENT | wiek / rozmiar | 7 dni / 1 GB | `infra/nats/streams.json` | edycja `streams.json` (bez env) |
| Strumien AUDIT | wiek / rozmiar | bez limitu wieku / 2 GB, deny_delete + deny_purge | `infra/nats/streams.json` | edycja `streams.json` (bez env) |
| Strumien DLQ | wiek / rozmiar | 90 dni / 512 MB | `infra/nats/streams.json` | edycja `streams.json` (bez env) |
| LLM | dzienny limit wywolan na agenta | 1000 / dzien (strefa Europe/Warsaw); `LlmBudget` wpiety w brame w `index.ts`; dodatkowo globalne limity tokenow i kosztu (patrz sekcja LLM) | `apps/core/src/index.ts` (`LLM_DAILY_LIMIT_PER_AGENT ?? 1000`), `apps/core/src/llm/budget.ts` | env `LLM_DAILY_LIMIT_PER_AGENT`, `LLM_BUDGET_*` |
| LLM | brama produkcyjna w agent-worker | `FakeLlmGateway` (M0) - brak realnych wywolan LLM, brak limitu | `apps/agent-worker/src/main.ts` (lin. 44) | brak limitu w kodzie |
| Agent-worker | maks. kroki (iteracje LLM + narzedzia) na zadanie | 10 | `apps/agent-worker/src/main.ts` (`maxSteps: 10`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Agent-worker | zadania roznoszone przez | `FOR UPDATE SKIP LOCKED LIMIT 1` na agenta | `apps/agent-worker/src/task-store.ts` | brak limitu w kodzie (parallelne workery bezpieczne) |
| Agent-worker | heartbeat | co 10 s, healthcheck 30 s | `apps/agent-worker/src/main.ts`, `infra/compose/docker-compose.yml` | env `HEARTBEAT_FILE` (tylko sciezka) |
| Cisza nocna | okno | 19:00-06:55 Europe/Warsaw | `packages/db/migrations/0001_core.sql` (klucz `night_mode` w `instance_settings`), `apps/core/src/settings/night-mode.ts` | wpis w `instance_settings` (SQL, bez env) |
| Kolejki dzialowe | interval petli tick | co 60 s | `apps/core/src/index.ts` (`setInterval(..., 60_000)`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Kolejki dzialowe | domyslne SLA (low / normal / high / urgent) | 2880 / 960 / 240 / 60 min czasu roboczego | `apps/core/src/queues/sla.ts` (`DEFAULT_SLA_MINUTES`) | kolumna `sla_minutes` kolejki (API/SQL, bez env) |
| Batch approvals | rozmiar paczki | 20 pozycji | `apps/core/src/inbox/batch.ts` (`BATCH_LIMIT = 20`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Batch approvals | losowe wymuszenie pojedynczego zatwierdzenia | 5% | `apps/core/src/inbox/batch.ts` (`FORCE_SINGLE_RATE = 0.05`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Outbox (NATS) | rozmiar partii | 50 | `apps/core/src/outbox/relay.ts` (`OUTBOX_BATCH_SIZE = 50`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Outbox (NATS) | maks. liczba prob | 5 | `apps/core/src/outbox/relay.ts` (`OUTBOX_MAX_ATTEMPTS = 5`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Outbox (NATS) | backoff | wykladniczy 1 s -> 2 s -> 4 s ... do 60 s | `apps/core/src/outbox/relay.ts` (`backoffMs`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Outbox (NATS) | interval petli | 1 s | `apps/core/src/outbox/relay.ts` (`pollIntervalMs ?? 1_000`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Logowanie | maks. nieudanych prob | 5 w oknie 15 min | `apps/core/src/auth/login.ts` (`LOGIN_MAX_FAILURES`, `LOGIN_WINDOW_MS`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Logowanie | maks. sledzonych kluczy throttle | 10_000 (LRU) | `apps/core/src/auth/login.ts` (`MAX_TRACKED`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Sesje | czas bezczynnosci / bezwzgledny | 1 h / 8 h | `apps/core/src/auth/sessions.ts` (`IDLE_TTL_MS`, `ABSOLUTE_TTL_MS`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Głębokość lancucha przyczynowego | twardy sufit | 5 | `packages/contracts/src/envelope.ts` (`MAX_DEPTH = 5`), `apps/core/src/api/events.ts` | klucz `max_causation_depth` w `instance_settings` (SQL, bez env); fail closed |
| MCP (wewnetrzny, core) | maks. rozmiar ciala HTTP | 1 MB | `apps/core/src/mcp/http.ts` (`MAX_BODY = 1_048_576`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| MCP (zewnietrzny, mcp-server) | maks. rozmiar ciala | 65 536 B (min 1024, max 1 MB) | `apps/mcp-server/src/http.ts` | env `ACOS_MCP_MAX_BODY_BYTES` |
| MCP (zewnietrzny, mcp-server) | TTL tokenu | 900 s (min 1, max 3600) | `apps/mcp-server/src/http.ts` | env `ACOS_MCP_TOKEN_MAX_TTL_SEC` |
| MCP (zewnietrzny, mcp-server) | limit wywolan na minute na klienta | 60 (CHECK 1..6000) | `apps/mcp-server/src/index.ts`, `packages/db/migrations/0143_mcp_clients.sql` | kolumna `rate_limit_per_min` w tabeli `mcp_clients` (SQL, bez env) |
| Poczta wychodzaca | dzienny limit | 200 | `packages/connectors/email-out/src/limits.ts` (DEFAULT_EMAIL_LIMITS) | wpis w `instance_settings.email` (SQL, bez env); CHECK w migracji 0113 |
| Poczta wychodzaca | limit na domene / kontakt | 40 / 2 | `packages/connectors/email-out/src/limits.ts` | wpis w `instance_settings.email` (SQL, bez env) |
| Poczta wychodzaca | rozgrzewanie (start, krok, sufit) | 20 / +10 / 200 na dzien | `packages/connectors/email-out/src/limits.ts` | wpis w `instance_settings.email` (SQL, bez env) |
| Blob store | weryfikacja skrotu po zapisie | SHA-256 (head po put); adapter `BlobStoreAdapter` istnieje, ale nie jest wpiety do produkcyjnego rejestru dokumentow w main | `apps/core/src/documents/blob-adapter.ts` | brak limitu w kodzie (zawsze, gdy adapter jest uzyty) |
| Blob store | nadpisywanie istniejacego klucza | zakazane: inna tresc = CONFLICT | `apps/core/src/documents/blob-adapter.ts`, `packages/storage/src/minio-adapter.ts` | brak limitu w kodzie (zasada) |
| Blob store | retencja / legal hold | do daty `retentionUntil` (metadata), legalHold | `packages/storage/src/minio-adapter.ts` (`RETENTION_LOCKED`) | wpis w metadanych bloba (API, bez env) |
| Blob store | maksymalny rozmiar obiektu | brak limitu w kodzie | brak w `packages/storage/src/` | brak limitu w kodzie |
| Retencja logow / danych | minimalna retencja logow | 6 miesiecy | `apps/core/src/compliance/retention.ts` (`MIN_RETENTION_MONTHS = 6`) | wpis w `instance_settings` (SQL, bez env) |
| Retencja logow / danych | okno dzienne czyszczenia | 07:00-18:00 Europe/Warsaw | `apps/core/src/compliance/retention-job.ts` (`RETENTION_WINDOW_START_HOUR = 7`, `RETENTION_WINDOW_END_HOUR = 18`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Retencja logow / danych | interval petli | co 15 min, 1 wykonanie na dzien | `apps/core/src/compliance/retention-job.ts` | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Kotwice audytu (WORM) | interval | co 60 min, tylko gdy `AUDIT_WORM_DIR` | `apps/core/src/audit/anchor.ts`, `apps/core/src/index.ts` | env `AUDIT_WORM_DIR` (sciezka) |
| P2P platnosci | odchylenie od kwoty referencyjnej | 30% | `apps/core/src/p2p/payment-exec.ts` (`DEVIATION_LIMIT_PERCENT = 30n`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| P2P ingest | okno dzienne / interval | 07:00-18:30, co 30 min | `apps/core/src/p2p/ingest/scheduler.ts` (`INGEST_WINDOW`) | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| Powiadomienia | okno zwalniania / interval | 07:00-18:30, co 60 s | `apps/core/src/notify/release-loop.ts` | hardkod w kodzie; brak env (zmiana = edycja kodu) |
| ChatOps | próg kwoty wymagajacej drugiego czynnika (amount_minor) | 100000 | `apps/core/src/index.ts` (`CHATOPS_AMOUNT_THRESHOLD_MINOR ?? 100000`), `apps/core/src/chatops/approval.ts` | env `CHATOPS_AMOUNT_THRESHOLD_MINOR` |

## Co sie stanie przy przekroczeniu

### Postgres

- Pool `core` (`max: 5`): kolejne polaczenia czekaja w kolejce pg; przy trwalej
  saturacji zapytania slowieja i w koncu time'outaja (parametr `max` w
  `apps/core/src/index.ts`). Brak jawnego limitu oczekujacych w kodzie.
- Pool `agent-worker` (`max: 3`): analogicznie, ale mniejsza tolerancja; worker
  zatrzymuje sie na zapytaniu do czasu wolnego polaczenia.
- Brak limitu liczby agentow w kodzie: kazdy dodatkowy kontener z innym
  `AGENT_ID` pobiera zadania z tej samej tabeli `tasks` przez
  `FOR UPDATE SKIP LOCKED` (`apps/agent-worker/src/task-store.ts`).
  Rownolezne workery nie blokuja sie nawzajem. Uwaga: `tasks.agent_id` jest
  kolumna z `REFERENCES` do `process_instances` tylko dla `instance_id`;
  `agent_id` jest opcjonalne - zadanie bez agenta nie jest pobierane przez
  zadnego workera.

### NATS JetStream

- `max_mem_store = 128 MB` / `max_file_store = 2 GB` (w `infra/nats/nats.conf`):
  przy przekroczeniu limitu rozmiaru strumien odrzuca nowe wiadomosci lub
  zamyka zapis do czasu uplaszczenia sie starszych (retention "limits" z
  `infra/nats/streams.json`). Brak jawnego komunikatu w kodzie aplikacyjnym.
- Strumien AUDIT (`deny_delete`, `deny_purge`, `max_bytes = 2 GB`): przy
  przekroczeniu 2 GB zapis jest zablokowany do czasu wolnego miejsca na dysku
  lub rozbudowy `max_bytes`. Brak auto-usuwania.

### LLM

- `LLM_DAILY_LIMIT_PER_AGENT` (domyślnie 1000): limit wywołań na agenta na dobę
  (Europe/Warsaw). `LlmBudget` jest wpięty w produkcyjną bramę `LlmGatewayImpl`
  (`apps/core/src/llm/wiring.ts`, `apps/core/src/index.ts`).
- Globalne limity instancji (nowe parametry, W22), liczone w `rate_counters`
  (klucze `llmtok:*`, `llmcost:*`), sprawdzane przed każdym wywołaniem dostawcy:

  | Env | Domyślnie | Znaczenie |
  |---|---|---|
  | `LLM_BUDGET_DAILY_TOKENS` | 2000000 | tokeny (wejście + wyjście) na dobę |
  | `LLM_BUDGET_MONTHLY_TOKENS` | 40000000 | tokeny na miesiąc kalendarzowy |
  | `LLM_BUDGET_DAILY_PLN` | 50 | koszt na dobę w PLN |
  | `LLM_BUDGET_MONTHLY_PLN` | 1000 | koszt na miesiąc w PLN |

  Niepoprawna lub niedodatnia wartość = domyślna. Przekroczenie rzuca
  `BUDGET_EXCEEDED` (HTTP 429), zapisuje `llm_calls.status = budget_exceeded`
  i wpis audytu `llm.budget.exceeded` (meta: `agent_id`, `rule`, `result`).
  Zużycie i limity: `GET /api/v1/llm/budget` (rola admin).
- Dostawcy z env (kolejność = fallback): `LLM_OLLAMA_URL` (+ `LLM_OLLAMA_MODEL`),
  `LLM_CODIX_URL` + `LLM_CODIX_API_KEY` (+ `LLM_CODIX_MODEL`),
  `LLM_GEMINI_URL` + `LLM_GEMINI_API_KEY` (+ `LLM_GEMINI_MODEL`). Brak env =
  brak dostawcy (brama zwraca `UNAVAILABLE`).
- Fallback dostawcy: gdy dostawca zwraca 429 lub >= 500, gateway przechodzi do
  nastepnego dostawcy. Gdy zadny nie odpowiada, rzuca `UNAVAILABLE`.
  (`apps/core/src/llm/gateway.ts`)

### Agent-worker

- `maxSteps = 10`: po przekroczeniu zadanie konczy sie jako
  `TaskAbort("Przekroczono limit kroków (10)")` i jest oznaczone jako `failed`
  w tabeli `tasks`. (`apps/agent-worker/src/worker.ts`)
- Cisza nocna (19:00-06:55 Europe/Warsaw): przy wykryciu ciszy wszystkie
  oczekujace zadania zostaja odlozone (`deferQueued`) do konca okna, a worker
  zwraca `quiet` i pauzuje na 60 s. (`apps/agent-worker/src/worker.ts`)

### Kolejki dzialowe (DeptQueue)

- Petla tick co 60 s (`apps/core/src/index.ts`): pozycje w kolejce sa
  przetwarzane co minute; przy przekroczeniu SLA eskalacja idzie przez
  `EscalationService` (w `apps/core/src/queues/`).

### Batch approvals

- Paczka > 20 pozycji: rzut `Paczka przekracza limit 20`
  (`apps/core/src/inbox/batch.ts`). Pozycje spoza reguli deterministicznych
  zostaja wyłączone z paczki z kodem exceptionu.

### Outbox (NATS)

- Po 5 nieudanych probach rekord trafia do `dead` (`OUTBOX_MAX_ATTEMPTS = 5`,
  `apps/core/src/outbox/relay.ts`). Backoff wykladniczy 1 s -> 60 s miedzy probami.
  Rekordy w `dead` zostaja w outboxie do recznej interwencji lub usuniecia.

### Logowanie

- 5 nieudanych prob w oknie 15 min: dalsze proby zostaja odrzucone z kodem
  `RATE_LIMITED` i naglowkiem `retry-after` = czas do konca okna
  (`apps/core/src/auth/login.ts`).

### Sesje

- Sesja bezczynna > 1 h: wygasa i user musi sie zalogowac ponownie
  (`IDLE_TTL_MS = 1 h` w `apps/core/src/auth/sessions.ts`).
- Sesja > 8 h od utworzenia: wygasa bezwzglednie (`ABSOLUTE_TTL_MS = 8 h`).

### Głębokość lancucha przyczynowego

- `causation_depth > 5` (twardy sufit): zapytanie zostaje odrzucone z kodem
  `DEPTH_EXCEEDED` (`apps/core/src/api/events.ts`, `packages/contracts/src/envelope.ts`).
  Ustawienie `max_causation_depth` w `instance_settings` pozwala zaciesc sufit,
  ale nie poluzyc ponad 5 (fail closed, `apps/core/src/internal-comm/depth.ts`).

### MCP (wewnetrzny i zewnietrzny)

- Ciało > 1 MB (wewnetrzny, `apps/core/src/mcp/http.ts`): `readJson` rzuca
  blad ("Ciało żądania przekracza limit") i `req.destroy()` zostaje
  wywolane; polaczenie jest zrywane przed odpowiedzią.
- Ciało > `ACOS_MCP_MAX_BODY_BYTES` (zewnietrzny, domyslnie 65536 B): zapytanie
  zostaje odrzucone. (`apps/mcp-server/src/http.ts`)
- > `rate_limit_per_min` wywolan na minute na klienta: zapytanie zostaje
  odrzucone z kodem `RATE_LIMITED` i `retry-after` = okno 60 s
  (`apps/mcp-server/src/index.ts`, `packages/db/migrations/0143_mcp_clients.sql`).

### Poczta wychodzaca

- Dzienny limit > 200: wysylka odrzucona z kodem `limit_daily`
  (`packages/connectors/email-out/src/sender.ts`, `packages/connectors/email-out/src/limits.ts`).
- Limit na domene > 40: kod `limit_domain`; na kontakt > 2: kod `limit_contact`.
  Sprawdzanie przez `peek` licznikow w `rate_counters`, wiec licznik nie rosnie
  przy odrzuceniu.
- Rozgrzewanie: w pierwszych dniach limit dzienny jest nizszy
  (start 20, +10 na dzien, sufit 200).

### Blob store

(Obowiazuje, gdy adapter `BlobStoreAdapter` jest uzyty - w main nie jest wpiety
do produkcyjnego rejestru dokumentow, patrz tabela.)

- Nadpisanie istniejacego klucza z inna trescia: rzut `CONFLICT`
  (`apps/core/src/documents/blob-adapter.ts`). Blob zostaje w starej wersji.
- Skrot SHA-256 po zapisie nie zgadza sie: rzut `INTEGRITY_FAILED`, blob
  zostaje w magazynie, ale aplikacja nie ma go zaufac.
- Skrot przy odczycie nie zgadza sie z oczekiwanym: rzut `INTEGRITY_FAILED`,
  blob jest traktowany jako uszkodzony.
- Usuniecie bloba objety `retentionUntil` lub `legalHold`: rzut
  `RETENTION_LOCKED` (`packages/storage/src/minio-adapter.ts`).

### Retencja logow / danych

- Minimalna retencja logow: 6 miesiecy (`MIN_RETENTION_MONTHS = 6` w
  `apps/core/src/compliance/retention.ts`). Próba czyszczenia starszych danych
  w oknie mniejszym niz 6 miesiecy zostaje odrzucona.
- Okno czyszczenia 07:00-18:00 Europe/Warsaw: przy wykryciu ciszy nocnej
  retencja zostaje wstrzymana do nastepnego okna dziennego.

### Kotwice audytu (WORM)

- Brak katalogu `AUDIT_WORM_DIR`: kotwiczenie jest wylaczone (core nie startuje
  `AnchorService`). (`apps/core/src/index.ts`)
- Interval 60 min: przy awarii katalogu WORM kotwice nie sa zapisywane,
  a blad jest logowany do loggera.

### P2P platnosci

- Odchylenie > 30% od kwoty referencyjnej: decyzja zostaje odrzucona z kodem
  `HELD` (`apps/core/src/p2p/payment-exec.ts`).
- Brak limitow: decyzja zostaje odrzucona z kodem `NO_LIMITS`.

### Powiadomienia

- Okno zwalniania 07:00-18:30: poza tym oknem powiadomienia czekaja w kolejce
  do nastepnego okna. Interval 60 s oznacza max. opoznienie ~1 minuty.
