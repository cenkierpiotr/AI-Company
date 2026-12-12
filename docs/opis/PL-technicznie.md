# AI Company OS: opis techniczny

[PL dla nietechnicznych](PL-dla-nietechnicznych.md) | [PL technicznie](PL-technicznie.md) | [EN for non-technical](EN-for-non-technical.md) | [EN technical](EN-technical.md) | [README](../../README.md)

## Spis treści

1. [Architektura](#1-architektura)
2. [Model danych i migracje](#2-model-danych-i-migracje)
3. [Bezpieczeństwo](#3-bezpieczeństwo)
4. [Agenci, manifesty i akredytacje](#4-agenci-manifesty-i-akredytacje)
5. [Moduły działowe i flagi](#5-moduły-działowe-i-flagi)
6. [Przełączniki opcjonalnych integracji (feature settings)](#6-przełączniki-opcjonalnych-integracji-feature-settings)
7. [Kill switch](#7-kill-switch)
8. [Backup, restore i DR](#8-backup-restore-i-dr)
9. [Obserwowalność](#9-obserwowalność)
10. [Testy](#10-testy)
11. [Instalacja](#11-instalacja)
12. [API i MCP](#12-api-i-mcp)
13. [Struktura repozytorium](#13-struktura-repozytorium)
14. [Linki do ADR i runbooków](#14-linki-do-adr-i-runbooków)
15. [Status i ograniczenia](#15-status-i-ograniczenia)

Dodatkowo: [Interfejs webowy (UI v2)](#interfejs-webowy-ui-v2)

## 1. Architektura

Monorepo pnpm w TypeScript (Node >= 24, ADR-0001), testy vitest, lint eslint.

Aplikacje (`apps/`):

- `core`: serwer Fastify; interfejs Next.js działa w tym samym procesie (zmienna `WEB_DIR`, ADR-0008),
- `agent-worker`: wykonawca zadań agentów,
- `web`: panel (Next.js, po polsku),
- `mcp-server`: serwer MCP (`acos-mcp`),
- `studio`: odtwarzacz scenariuszy demonstracyjnych (React, Vite).

Pakiety (`packages/`): `connectors`, `contracts`, `crypto`, `db`, `guardrails`, `storage`, `testing`.

Usługi infrastruktury (Docker Compose, `infra/compose`): Postgres 17 z pgvector, NATS 2.10 JetStream, magazyn blobów (usługa nazwana `minio`, faktycznie SeaweedFS z API S3, ADR-0015), Presidio i brama LLM nie są osobnymi usługami Compose: działają wewnątrz kontenera `core` (ADR-0006, ADR-0005). Opcjonalny profil `monitoring`: Prometheus, Alertmanager, blackbox, node exporter i exporter NATS; gotowy dashboard dla Grafany leży w `infra/grafana`, ale sama Grafana nie jest częścią Compose.

```mermaid
flowchart LR
  U[Panel web / API / MCP] --> C[core: Fastify + Next.js]
  C --> PG[(Postgres 17 + pgvector)]
  C --> N[NATS JetStream]
  C --> B[(Blob store S3)]
  C --> G[Brama LLM + Presidio]
  N --> W[agent-worker]
  W --> PG
  W --> G
```

NATS nie jest źródłem prawdy (ADR-0004): prawda jest w Postgresie, a NATS służy do dostarczania zdarzeń i zadań. Reguły i polityki wykonuje silnik reguł (ADR-0007).

## 2. Model danych i migracje

- Czysty SQL i postgres.js, bez ORM (ADR-0002).
- Migracje w `packages/db/migrations`, aktualnie do `0599_feature_settings.sql`. Numeracja ma celowe luki, opisane w [migrations-numbering](../runbooks/migrations-numbering.md).
- Migracje stosuje runner z `packages/db` (usługa Compose `migrate`, profil `admin`, uruchamiana kontem admina), tylko do przodu, z sumami kontrolnymi: zmiana już zastosowanego pliku kończy się błędem, więc dodaje się nowe pliki (ADR-0002).
- Ważne tabele: `audit_log` (łańcuch hashy), `agent_manifests`, `agent_accreditations`, `kill_switch_cosign` (0597, z grantami w 0598), `feature_settings` (0599). Klasa ryzyka agenta to kolumna `agents.risk_class` (0596).
- Wektory (pgvector) służą do warstwy wiedzy (Knowledge Layer).

## 3. Bezpieczeństwo

- **Role bazy:** `acos_app` (login aplikacji, członek roli `app_rw`) i `app_worker` (login workera, osobny sekret); migracje wykonuje oddzielne konto admina. Uprawnienia przez GRANT/REVOKE. Row Level Security (RLS) nie jest używane w repozytorium. Izolację zapewniają role i GRANT-y oraz logika aplikacji; RLS to otwarta rekomendacja, nie istniejąca funkcja. Szczegóły: [db-roles](../runbooks/db-roles.md).
- **Audyt:** `audit_log` ma łańcuch hashy, a rola aplikacji nie ma uprawnień do UPDATE/DELETE; głowa łańcucha jest kotwiczona poza Postgresem w lokalnym magazynie WORM, opcjonalnie także OpenTimestamps ([audit-anchor](../runbooks/audit-anchor.md), ADR-0009).
- **Kryptografia:** crypto-shredding przez zniszczenie klucza danej osoby (ADR-0003, ADR-0020); klucz główny KEK zarządzany przez sops i age.
- **Uwierzytelnianie:** role człowieka viewer, approver, admin, compliance; WebAuthn jako drugi czynnik dla decyzji wysokiego ryzyka.
- **E-podpis:** wyłącznie człowiek (ADR-0014). Próba podpisu przez agenta kończy się odmową `FORBIDDEN` i zdarzeniem `document.sign_denied`.
- **Szyfrowane kopie:** dump i klucze szyfrowane age; opcjonalnie podpisany manifest sum (`BACKUP_SIGN_KEY`), weryfikowany przy restore.
- **Dane osobowe:** Presidio (sidecar w `core`) maskuje PII przed wywołaniem modeli językowych; brama LLM nie wysyła PII do dostawcy bez wpisanej umowy powierzenia (ADR-0005, ADR-0006).
- **Sieć:** ACL NATS ([nats-acl](../runbooks/nats-acl.md)), certyfikaty (`infra/ops/rotate-certs.sh`, `infra/pki`).

## 4. Agenci, manifesty i akredytacje

- `agent_manifests`: manifest agenta (spec YAML, wersja, maksymalna autonomia); klasa ryzyka agenta (`low`, `medium`, `critical`) to `agents.risk_class`.
- `agent_accreditations`: formalne uprawnienie do konkretnych skilli.
- AI HR proponuje role i agentów z biblioteki 418 person; zatrudnienie wymaga zgody człowieka.
- Mały zespół (ADR-0027): `GET /api/v1/small-team/questions`, `POST /recommend`, `POST /apply` (admin, idempotentne; polityki ADR-0025 przez `applyPreset`, szkice zatrudnienia 4 ról, flagi wykonawcze nie są włączane; zapis w `small_team_applications`, migracja 0604).
- Własna rola (ADR-0026): `/api/v1/ai-hr/custom-roles` (szkic, `/approve`, `/reject`); approve tworzy szkic AI HR i pozycję `ai_hr.hire` w Skrzynce, agent powstaje dopiero po zatwierdzeniu człowieka. UI: `/ai-hr/maly-zespol`, `/ai-hr/wlasna-rola`.
- Auto-akredytacja: przełącznik `auto_accreditation`, domyślnie OFF. Klasa `critical` nigdy nie jest akredytowana automatycznie.
- Polityki akceptacji (ADR-0025, przyjęte; implementacja wg planu (dokument roboczy, poza tym repozytorium)): człowiek z rolą admin ustawia tryb `auto`, `auto_notify` albo `require_approval` per kategoria, agent i próg; presety Pełna swoboda, Zrównoważony, Ostrożny. Nowe instancje domyślnie `auto`, istniejące migrują na `require_approval` (migracje 0600/0601). Oś L1-L4 zostaje sufitem (`manifest.max_autonomy`). Twarde podłogi: kill switch, e-podpis tylko człowiek, kwarantanna `untrusted`, `data_deletion` zawsze `require_approval`; `payment` i `tax_filing` domyślnie `require_approval` także w Pełnej swobodzie, `auto` po jawnej zgodzie (`approval_consents`). Do czasu etapu 4 planu kod działa wyłącznie w trybie draft.
- Checklista uruchomienia agentów: [go-live-agents](../runbooks/go-live-agents.md); zdjęcia agentów: [agent-photos](../runbooks/agent-photos.md).

## 5. Moduły działowe i flagi

Moduły w `apps/core/src/<dzial>` mają flagę `<MODUL>_ENABLED` (rejestr w `apps/core/src/module-flags.ts`; część ma aliasy, np. `KM_ENABLED`, [nazewnictwo-modulow](../operator/nazewnictwo-modulow.md)), domyślnie wyłączoną (włącza tylko wartość `1`), działają w trybie draft z portami fake (ADR-0023, ADR-0024).

Moduły: agile, authorities, bhp-esg, bi, board, budgeting, change-mgmt, collections, controls, crm, facilities, group, hr, industry, insurance, internal-audit, investor-relations, isms, itsm, knowledge-mgmt, lean-sixsigma, ledger, legal, logistics, maintenance, marketing, payroll, pmo, policies, portals, pr-comms, procurement, production, profiles, projects, qms, r-and-d, risk, sales-invoicing, service-billing, strategy, support.

Flagi integracji:

| Funkcja | Flaga | Domyślnie | ADR |
| :--- | :--- | :--- | :--- |
| Eksport paczek KSeF | `KSEF_EXPORT_ENABLED=1` | wyłączone | [ADR-0017](../adr/0017-ksef-export-scheduler.md) |
| Import ERP | `ERP_IMPORT_ENABLED` | wyłączone | [ADR-0018](../adr/0018-erp-import-pipeline.md) |
| Telefonia SIP/SMS | `ACOS_TELEPHONY_MODE=live` i `ACOS_TELEPHONY_ALLOWED_HOSTS` | `draft` | [ADR-0019](../adr/0019-telephony-modes-hmac-metrics.md) |
| Silnik DAG procesów | `ACOS_WORKFLOW_ENABLED=1` | wyłączone | [ADR-0023](../adr/0023-kolejnosc-dzialow-i-tryb-draft-fal-47-53.md) |

Pełna lista zmiennych: [zmienne-srodowiskowe](../operator/zmienne-srodowiskowe.md), checklista: [checklista-integracji](../operator/checklista-integracji.md).

## 6. Przełączniki opcjonalnych integracji (feature settings)

- Tabela `feature_settings` (migracja 0599).
- API: `/api/settings/features`; zmiana `PUT /api/settings/features/:key` tylko dla admina, z wpisem w audycie.
- Panel: `/ustawienia`, sekcja "Przełączniki opcjonalnych integracji".
- Przełączniki: `alert_email`, `auto_accreditation`, `offsite_backup`, wszystkie domyślnie OFF. Pusta tabela oznacza wszystko wyłączone.
- Uwagi: `alert_email` wymaga hasła SMTP skonfigurowanego dla Alertmanagera (poza repozytorium); `offsite_backup` jest na razie informacyjny, skrypt `backup-offsite.sh` go nie czyta.
- Pomocnik CLI: `infra/ops/feature-setting.sh`.

## 7. Kill switch

- Punkty wejścia: `POST /admin/kill-switch` i `/api/v1/admin/kill-switch`; wymagany powód, tylko admin.
- Zakres: globalnie, dla agenta albo dla konektora.
- Cztery oczy: zatrzymanie agenta klasy `critical` wymaga współpodpisu drugiego admina (tabela `kill_switch_cosign`, kod jednorazowy ważny 1 godzinę).
- Alert `KillSwitchEngagedLong` po 4 godzinach aktywności; metrykę wystawia `infra/ops/killswitch-metric.sh` (timer systemd).
- Runbook: [kill-switch](../runbooks/kill-switch.md).

## 8. Backup, restore i DR

- Cele: RPO 24 godziny, RTO 4 godziny.
- Skrypty w `infra/ops`: `backup-run.sh`, `backup.sh`, `backup-offsite.sh`, `restore-test.sh`, `restore-drill.sh`, `kek-export.sh`, `kek-restore.sh`, `age-rotate.sh`.
- Timery systemd: kopie i restore-drill (instalowane przez `INSTALL_TIMERS`).
- Cisza nocna: skrypty operacyjne nie startują domyślnie między 19:00 a 06:55 (`night-guard.sh`, okno zmienne `NIGHT_START`/`NIGHT_END`, kod wyjścia 75 oznacza pauzę).
- Runbooki: [backup-restore](../runbooks/backup-restore.md), [disaster-recovery](../runbooks/disaster-recovery.md).

## 9. Obserwowalność

Prometheus v2.55.1, Alertmanager v0.27.0, blackbox, node exporter i exporter NATS. Reguły alertów w `infra/prometheus/rules/`, dashboard dla Grafany w `infra/grafana/dashboards` (Grafana poza Compose). Profil Compose `monitoring` (włączany przez `MONITORING=on` w instalatorze). Runbook: [observability](../runbooks/observability.md).

## 10. Testy

| Polecenie | Zakres |
| :--- | :--- |
| `pnpm test:unit` | testy jednostkowe (vitest) |
| `pnpm test:int` | testy integracyjne |
| `pnpm test:e2e` | testy end-to-end |
| `pnpm test:ops` | testy skryptów operacyjnych (`infra/ops/test`) |
| `pnpm lint`, `pnpm typecheck` | statyczna kontrola kodu |
| `pnpm schemas:check`, `pnpm golden:matrix:check` | spójność schematów i macierzy wzorcowej |
| `pnpm adversarial:*` | scenariusze adwersaryjne |


## 11. Instalacja

`infra/install/install.sh` (ręcznie `infra/bootstrap/bootstrap.sh`): instancja działa na loginie `acos_app` (`app_rw`), instaluje timery kopii i restore-drill (`INSTALL_TIMERS`), opcjonalnie eksportuje KEK (`KEK_RECIPIENTS`), tworzy pierwszego administratora (`ADMIN_LOGIN`) i z `MONITORING=on` uruchamia monitoring. Aktualizacja: `infra/install/update.sh`, runbook [update](../runbooks/update.md). Wzorce konfiguracji: `infra/install/instance.env.example`, `infra/compose/app.env.example`.

## 12. API i MCP

- REST w `apps/core` (Fastify), kontrakty w `packages/contracts`.
- `apps/mcp-server` (`acos-mcp`): m.in. narzędzia `tasks_list`, `knowledge_query`, `domain_list_modules`, `domain_query`.
- Warstwa MCP w rdzeniu: `apps/core/src/mcp`.
- Output Engine: adaptery, webhooki, klienci MCP i integracje SaaS do sterowania systemami biznesowymi.

## 13. Struktura repozytorium

```
apps/        core, agent-worker, web, mcp-server, studio
packages/    connectors, contracts, crypto, db, guardrails, storage, testing
infra/       bootstrap, compose, grafana, install, nats, ops, pki, postgres, presidio, prometheus
docs/        adr, runbooks, operator, security, marketing, opis, superpowers
tests/       e2e, adversarial
scripts/     narzędzia repozytorium
```

## 14. Linki do ADR i runbooków

ADR (indeks: [docs/adr/README.md](../adr/README.md)):

| ADR | Temat |
| :--- | :--- |
| [0001](../adr/0001-monorepo-pnpm-typescript.md) | monorepo pnpm i TypeScript |
| [0002](../adr/0002-orm-migrations.md) | SQL i migracje |
| [0003](../adr/0003-crypto-shredding.md) | crypto-shredding |
| [0004](../adr/0004-nats-not-source-of-truth.md) | NATS nie jest źródłem prawdy |
| [0005](../adr/0005-llm-gateway.md) | brama LLM |
| [0006](../adr/0006-presidio-sidecar.md) | Presidio |
| [0007](../adr/0007-rules-engine.md) | silnik reguł |
| [0008](../adr/0008-ui-in-core.md) | UI w rdzeniu |
| [0009](../adr/0009-audit-anchor-store.md) | kotwice audytu |
| [0010](../adr/0010-chatops-channel.md) | kanał ChatOps |
| [0011](../adr/0011-ksef-source.md) | źródło KSeF |
| [0012](../adr/0012-first-erp.md) | pierwszy ERP |
| [0013](../adr/0013-org-identity-channels.md) | tożsamość i kanały |
| [0014](../adr/0014-podpis-elektroniczny.md) | podpis elektroniczny |
| [0015](../adr/0015-blobstore-minio.md) | magazyn blobów |
| [0016](../adr/0016-k3s-decision.md) | decyzja o k3s |
| [0017](../adr/0017-ksef-export-scheduler.md) | eksport KSeF |
| [0018](../adr/0018-erp-import-pipeline.md) | import ERP |
| [0019](../adr/0019-telephony-modes-hmac-metrics.md) | telefonia |
| [0020](../adr/0020-draft-fallback-subject-i-crypto-shredding.md) | draft fallback i shredding |
| [0021](../adr/0021-rejestr-odroczen-fal-38-43.md) | rejestr odroczeń |
| [0022](../adr/0022-hwm-vs-ksef-restrict-i-kwarantanna-erp.md) | HWM, KSeF, kwarantanna ERP |
| [0023](../adr/0023-kolejnosc-dzialow-i-tryb-draft-fal-47-53.md) | kolejność działów, tryb draft (zasada zastąpiona częściowo przez ADR-0025) |
| [0025](../adr/0025-polityki-akceptacji.md) | polityki akceptacji |
| [0024](../adr/0024-moduly-dzialowe-fal-48-54.md) | moduły działowe |

Runbooki (`docs/runbooks`): [agent-photos](../runbooks/agent-photos.md), [audit-anchor](../runbooks/audit-anchor.md), [backup-restore](../runbooks/backup-restore.md), [capacity](../runbooks/capacity.md), [chaos](../runbooks/chaos.md), [db-roles](../runbooks/db-roles.md), [disaster-recovery](../runbooks/disaster-recovery.md), [go-live-agents](../runbooks/go-live-agents.md), [import-1000](../runbooks/import-1000.md), [kill-switch](../runbooks/kill-switch.md), [ksef-erp](../runbooks/ksef-erp.md), [migrations-numbering](../runbooks/migrations-numbering.md), [nats-acl](../runbooks/nats-acl.md), [observability](../runbooks/observability.md), [staging-dell](../runbooks/staging-dell.md), [staging-smoke](../runbooks/staging-smoke.md), [telephony](../runbooks/telephony.md), [update](../runbooks/update.md).

## Interfejs webowy (UI v2)

- Interfejs v2 jest jedynym trybem pracy (tryb legacy usunięty), z ciemnym motywem.
- Nawigacja główna: Pulpit, Biuro, Skrzynka, Zespół AI, Raport, Ustawienia oraz katalog Wszystkie moduły (ponad 60 ekranów modułowych).
- Biuro: mapa działów i biurek agentów z panelem agenta; AI CEO (Ania) kieruje działami.
- Skrzynka decyzji: trzy strefy ryzyka (Krytyczne, Wymaga uwagi, Rutynowe), podgląd skutku i dane źródłowe ze szkicu.
- Dla pozycji krytycznych wymuszone tarcie: otwarcie 2 sekcji i 3 s zwłoki, zanim zatwierdzenie stanie się aktywne. Okno cofnięcia 5 s.
- Skróty Alt+J/K/A/E/R oraz paczki zatwierdzeń dla pozycji rutynowych.
- Kreator zatrudnienia agenta w 4 krokach (Rola, Persona, Uprawnienia, Podsumowanie) tworzy szkic roli; zatrudnienie wymaga zgody człowieka.
- 1000 portretów agentów z oznaczeniem AI; grywalizacja: poziomy firmy i XP.
- Kill switch w interfejsie wymaga powodu i potwierdzenia.
- Responsywność: dolna nawigacja na urządzeniach mobilnych. Dostępność WCAG 2.1/2.2 AA, automatyczny test axe bez naruszeń.
- Polityka CSP bez `unsafe-inline`.
- Ekrany demo działają wyłącznie na danych syntetycznych (Medium Company); testy e2e obejmują przejście po trasach.

Zastrzeżenie: kod nadal działa w trybie draft (polityki akceptacji przyjęte w ADR-0025, wdrożenie wg planu) i system nie został zweryfikowany na prawdziwej firmie.

## 15. Status i ograniczenia

- Implementacja w falach; bieżący stan w [.ai/STATUS.md](../../.ai/STATUS.md).
- Dogfooding na realnych danych nie wystartował (dziennik M5 jest pusty); istnieje tylko syntetyczny przebieg skryptu, nie będący dowodem. Wartość biznesowa nie jest zweryfikowana.
- KSeF sprawdzony na nagraniach syntetycznych, bez weryfikacji na żywo.
- Brak RLS w bazie (patrz sekcja 3).
- Dane prawne (umowy powierzenia przetwarzania z dostawcami modeli, akredytacje) uzupełnia właściciel; do czasu wpisu umów brama LLM nie wysyła promptów z PII do zewnętrznych dostawców (dozwolony tylko model lokalny).
- Zewnętrzny audyt bezpieczeństwa: przygotowano zakres i pakiet dla audytora (`docs/security`), wyniku audytu brak.
