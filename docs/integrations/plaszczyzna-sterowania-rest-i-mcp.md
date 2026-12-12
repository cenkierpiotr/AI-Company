# Płaszczyzna sterowania: REST i narzędzia MCP (W6)

Źródło: spec (dokument roboczy, poza tym repozytorium) (sekcja "Główne endpointy REST"), ADR-0014 (podpis tylko człowiek), ADR-0023 (draft + approval). Kod: `apps/core/src/control-plane`, `apps/mcp-server/src/control-tools.ts`.

## Zasady wspólne

- Uwierzytelnienie: sesja człowieka. Zapisy wymagają roli `admin` lub `approver`; odczyt zadań każdej roli. Agent i klient MCP dostają `FORBIDDEN` przy próbie zapisu lub decyzji.
- Każdy zapis wymaga nagłówka `Idempotency-Key` (8-128 znaków). Powtórka z tą samą treścią zwraca zapisaną odpowiedź (nagłówek `Idempotent-Replayed: true`); ta sama wartość z inną treścią to `IDEMPOTENCY_CONFLICT`.
- Nagłówek `X-Correlation-Id` (UUID) jest przenoszony do błędów i audytu; brak = nowy UUID. Błędy mają kształt `ActionableError`.
- Zapisy trafiają do audytu (tylko identyfikatory i metadane, bez treści).
- Nic tu nie ma efektu zewnętrznego. Agent powstaje jako szkic i nigdy nie jest aktywowany przez te endpointy (aktywacja wymaga rejestru systemów AI i akredytacji).

## Endpointy

| Metoda i ścieżka | Opis |
|---|---|
| `POST /api/v1/agents/manifests` | Rejestracja manifestu (schemat strict, `api_version: v1alpha1`). Niezmienne wersje: ten sam hash = ta sama wersja (200), zmiana = kolejna wersja (201). Zakazane narzędzia: `execute_safe_sql`, `vault_fetch_secret`, `publish_event`. |
| `POST /api/v1/agents` | Szkic agenta z manifestu (`manifest_name`, `job_title`, opcjonalnie `style`, `department`). `mode: draft` (domyślnie) lub `approval` (dodatkowo wniosek o aktywację, `approval_proposal_id`). |
| `POST /api/v1/processes/instances` | Start instancji procesu z `processes/*.yaml` (`process`, `entity_ref`). Kroki `approval` nie tworzą zadań. Powtórka z tym samym kluczem nie dubluje instancji. |
| `GET /api/v1/tasks` | Lista zadań: `status` (`pending` = `queued`, `running`, `done`, `failed`), `agent_id`, `type`, `instance_id`, `limit` (1-200), `cursor`. Odpowiedź `{ items, next_cursor }`; treść zadań (payload) nie jest zwracana. |
| `POST /api/v1/control-plane/proposals/:id/decision` | Decyzja człowieka (`approve` / `reject`) dla szkiców z MCP i wniosków o aktywację. `approve` wykonuje operację jako ten człowiek. |
| `GET/POST /api/v1/knowledge/query` | Alias `GET /api/v1/kb/search` (POST przyjmuje `{ query | q, limit }`). Ta sama logika, ACL i taint. |

## Narzędzia MCP

Dostępne wyłącznie dla klientów z jawną zgodą (`allowedTools`), z limitem, audytem i przypiętym hashem opisu.

- `agents_register_manifest`, `agents_create`, `processes_start`: tylko szkic. Walidują treść tym samym schematem co REST i zapisują wniosek `pending_approval` (deduplikacja po treści i kliencie). Nie wykonują operacji. Rejestr przyjmuje je wyłącznie przez `publishDraft` (`draftOnly`, `requiresApproval`); zwykłe `publish` nadal akceptuje tylko `readOnly`.
- `tasks_list`, `knowledge_query`: tylko odczyt.

Decyzję o wniosku podejmuje człowiek przez REST (powyżej). Klient MCP nie ma narzędzia decyzji.

## Ograniczenia obecnego wdrożenia

- Manifesty (`agent_manifests`), lista zadań (`tasks`) i instancje procesów (`process_instances`, definicja wstawiana jako nieaktywna) są w Postgresie. Szkice agentów, wnioski i odpowiedzi idempotentne są w pamięci procesu (bez migracji, do osobnej decyzji).
- Nazwa agenta z YAML jest mapowana na stabilny UUID (nazwa na UUID v5-podobny), dopóki nie ma rejestru nazw agentów.
- Tożsamość i profil agenta (dane osobowe w `pii_vault`) powstają dopiero po zatwierdzeniu, istniejącą ścieżką `agent-identity`.
- Podłączenie narzędzi do serwera HTTP MCP (`publishControlTools`) wymaga osobnej decyzji o liście klientów i uprawnień.

## Włączanie narzędzi MCP

Narzędzia sterujące są publikowane w rejestrze MCP tylko przy `ACOS_MCP_CONTROL_TOOLS_ENABLED=1` (domyślnie wyłączone; funkcja `registerControlToolsIfEnabled` w `apps/mcp-server/src/control-tools.ts`). Model uprawnień bez zmian: zapis wyłącznie jako szkic (`draftOnly`, `requiresApproval`), decyzja człowieka przez REST, deny by default przez `allowedTools` klienta, audyt każdego wywołania w `McpGateway`.
