# AI Company OS: technical description

[PL dla nietechnicznych](PL-dla-nietechnicznych.md) | [PL technicznie](PL-technicznie.md) | [EN for non-technical](EN-for-non-technical.md) | [EN technical](EN-technical.md) | [README](../../README.md)

## Table of contents

1. [Architecture](#1-architecture)
2. [Data model and migrations](#2-data-model-and-migrations)
3. [Security](#3-security)
4. [Agents, manifests and accreditations](#4-agents-manifests-and-accreditations)
5. [Department modules and flags](#5-department-modules-and-flags)
6. [Optional integration switches (feature settings)](#6-optional-integration-switches-feature-settings)
7. [Kill switch](#7-kill-switch)
8. [Backup, restore and DR](#8-backup-restore-and-dr)
9. [Observability](#9-observability)
10. [Tests](#10-tests)
11. [Installation](#11-installation)
12. [API and MCP](#12-api-and-mcp)
13. [Repository layout](#13-repository-layout)
14. [ADR and runbook links](#14-adr-and-runbook-links)
15. [Status and limitations](#15-status-and-limitations)

Also: [Web interface (UI v2)](#web-interface-ui-v2)

## 1. Architecture

A pnpm monorepo in TypeScript (Node >= 24, ADR-0001), tested with vitest and linted with eslint.

Applications (`apps/`):

- `core`: Fastify server; the Next.js UI runs in the same process (`WEB_DIR`, ADR-0008),
- `agent-worker`: executes agent tasks,
- `web`: the panel (Next.js, Polish UI),
- `mcp-server`: MCP server (`acos-mcp`),
- `studio`: scenario player for demos (React, Vite).

Packages (`packages/`): `connectors`, `contracts`, `crypto`, `db`, `guardrails`, `storage`, `testing`.

Infrastructure (Docker Compose, `infra/compose`): Postgres 17 with pgvector, NATS 2.10 JetStream, a blob store (the service is named `minio` but is SeaweedFS with an S3 API, ADR-0015), Presidio and the LLM gateway are not separate Compose services: they run inside the `core` container (ADR-0006, ADR-0005). An optional `monitoring` profile adds Prometheus, Alertmanager, blackbox, node exporter and a NATS exporter; a ready Grafana dashboard lives in `infra/grafana`, but Grafana itself is not part of Compose.

```mermaid
flowchart LR
  U[Web panel / API / MCP] --> C[core: Fastify + Next.js]
  C --> PG[(Postgres 17 + pgvector)]
  C --> N[NATS JetStream]
  C --> B[(S3 blob store)]
  C --> G[LLM gateway + Presidio]
  N --> W[agent-worker]
  W --> PG
  W --> G
```

NATS is not the source of truth (ADR-0004): Postgres is. NATS only carries events and tasks. Rules are evaluated by a rules engine (ADR-0007).

## 2. Data model and migrations

- Plain SQL with postgres.js, no ORM (ADR-0002).
- Migrations live in `packages/db/migrations`, currently up to `0599_feature_settings.sql`. Numbering has intentional gaps, documented in [migrations-numbering](../runbooks/migrations-numbering.md).
- Migrations are applied by the runner in `packages/db` (Compose service `migrate`, profile `admin`, run with the admin account), forward only, with checksums: changing an already applied file fails, so new files are added instead (ADR-0002).
- Key tables: `audit_log` (hash chain), `agent_manifests`, `agent_accreditations`, `kill_switch_cosign` (0597, grants in 0598), `feature_settings` (0599). The agent risk class is the column `agents.risk_class` (0596).
- pgvector backs the Knowledge Layer.

## 3. Security

- **Database roles:** `acos_app` (application login, member of the `app_rw` role) and `app_worker` (worker login, separate secret); migrations run under a separate admin account. Permissions via GRANT/REVOKE. Row Level Security (RLS) is not used in this repository. Isolation relies on roles, GRANTs and application logic; RLS is an open recommendation, not an existing feature. See [db-roles](../runbooks/db-roles.md).
- **Audit:** `audit_log` is hash-chained and the application role has no UPDATE/DELETE on it; the chain head is anchored outside Postgres in a local WORM store, optionally also with OpenTimestamps ([audit-anchor](../runbooks/audit-anchor.md), ADR-0009).
- **Cryptography:** crypto-shredding by destroying a person's key (ADR-0003, ADR-0020); the master key (KEK) is managed with sops and age.
- **Authentication:** human roles viewer, approver, admin, compliance; WebAuthn as the second factor for high-risk decisions.
- **E-signature:** humans only (ADR-0014). An agent attempting to sign is refused with `FORBIDDEN` and a `document.sign_denied` event.
- **Encrypted backups:** the dump and keys are age-encrypted; an optional signed checksum manifest (`BACKUP_SIGN_KEY`) is verified on restore.
- **Personal data:** Presidio (a sidecar in `core`) masks PII before language-model calls; the LLM gateway does not send PII to a vendor without a recorded processing agreement (ADR-0005, ADR-0006).
- **Network:** NATS ACLs ([nats-acl](../runbooks/nats-acl.md)), certificates (`infra/ops/rotate-certs.sh`, `infra/pki`).

## 4. Agents, manifests and accreditations

- `agent_manifests` hold an agent's manifest (YAML spec, version, maximum autonomy); the agent risk class (`low`, `medium`, `critical`) is `agents.risk_class`.
- `agent_accreditations` grant formal permission for specific skills.
- AI HR proposes roles and agents from a library of 418 personas; hiring needs human approval.
- Small team (ADR-0027): `GET /api/v1/small-team/questions`, `POST /recommend`, `POST /apply` (admin, idempotent; ADR-0025 policies via `applyPreset`, hiring drafts for 4 roles, execution flags are not enabled; stored in `small_team_applications`, migration 0604).
- Custom role (ADR-0026): `/api/v1/ai-hr/custom-roles` (draft, `/approve`, `/reject`); approve creates an AI HR draft and an `ai_hr.hire` inbox item, the agent is created only after human approval. UI: `/ai-hr/maly-zespol`, `/ai-hr/wlasna-rola`.
- Auto-accreditation: the `auto_accreditation` switch, OFF by default. The `critical` class is never accredited automatically.
- Approval policies (ADR-0025, adopted; implementation per (dokument roboczy, poza tym repozytorium)): a human with the admin role sets `auto`, `auto_notify` or `require_approval` per category, agent and threshold; presets Full freedom, Balanced, Cautious. New instances default to `auto`, existing ones migrate to `require_approval` (migrations 0600/0601). The L1-L4 axis stays as a ceiling (`manifest.max_autonomy`). Hard floors: kill switch, e-signature only by a human, `untrusted` quarantine, `data_deletion` always `require_approval`; `payment` and `tax_filing` default to `require_approval` even under Full freedom, `auto` only after explicit consent (`approval_consents`). Until stage 4 of the plan the code runs in draft mode only.
- Go-live checklist: [go-live-agents](../runbooks/go-live-agents.md); agent photos: [agent-photos](../runbooks/agent-photos.md).

## 5. Department modules and flags

Modules under `apps/core/src/<department>` each have a `<MODULE>_ENABLED` flag (registry in `apps/core/src/module-flags.ts`; some have aliases such as `KM_ENABLED`, see [nazewnictwo-modulow](../operator/nazewnictwo-modulow.md), Polish), OFF by default (only the value `1` enables it), run in draft mode with fake ports (ADR-0023, ADR-0024).

Modules: agile, authorities, bhp-esg, bi, board, budgeting, change-mgmt, collections, controls, crm, facilities, group, hr, industry, insurance, internal-audit, investor-relations, isms, itsm, knowledge-mgmt, lean-sixsigma, ledger, legal, logistics, maintenance, marketing, payroll, pmo, policies, portals, pr-comms, procurement, production, profiles, projects, qms, r-and-d, risk, sales-invoicing, service-billing, strategy, support.

Integration flags:

| Feature | Flag | Default | ADR |
| :--- | :--- | :--- | :--- |
| KSeF package export | `KSEF_EXPORT_ENABLED=1` | off | [ADR-0017](../adr/0017-ksef-export-scheduler.md) |
| ERP import | `ERP_IMPORT_ENABLED` | off | [ADR-0018](../adr/0018-erp-import-pipeline.md) |
| SIP/SMS telephony | `ACOS_TELEPHONY_MODE=live` and `ACOS_TELEPHONY_ALLOWED_HOSTS` | `draft` | [ADR-0019](../adr/0019-telephony-modes-hmac-metrics.md) |
| Process DAG engine | `ACOS_WORKFLOW_ENABLED=1` | off | [ADR-0023](../adr/0023-kolejnosc-dzialow-i-tryb-draft-fal-47-53.md) |

Full variable list (Polish): [zmienne-srodowiskowe](../operator/zmienne-srodowiskowe.md); checklist: [checklista-integracji](../operator/checklista-integracji.md).

## 6. Optional integration switches (feature settings)

- Table `feature_settings` (migration 0599).
- API: `/api/settings/features`; changes via `PUT /api/settings/features/:key`, admin only, audited.
- Panel: `/ustawienia`, section "Optional integration switches".
- Switches: `alert_email`, `auto_accreditation`, `offsite_backup`, all OFF by default. An empty table means everything is off.
- Notes: `alert_email` needs an SMTP password configured for Alertmanager (kept outside the repository); `offsite_backup` is informational for now, `backup-offsite.sh` does not read it.
- CLI helper: `infra/ops/feature-setting.sh`.

## 7. Kill switch

- Entry points: `POST /admin/kill-switch` and `/api/v1/admin/kill-switch`; a reason is required, admin only.
- Scope: global, per agent or per connector.
- Four eyes: stopping a `critical` agent needs a co-signature from a second admin (table `kill_switch_cosign`, one-time code valid for 1 hour).
- Alert `KillSwitchEngagedLong` fires after 4 hours of activity; the metric is exported by `infra/ops/killswitch-metric.sh` (systemd timer).
- Runbook: [kill-switch](../runbooks/kill-switch.md).

## 8. Backup, restore and DR

- Targets: RPO 24 hours, RTO 4 hours.
- Scripts in `infra/ops`: `backup-run.sh`, `backup.sh`, `backup-offsite.sh`, `restore-test.sh`, `restore-drill.sh`, `kek-export.sh`, `kek-restore.sh`, `age-rotate.sh`.
- systemd timers: backups and restore drill (installed with `INSTALL_TIMERS`).
- Quiet hours: ops scripts by default do not start between 19:00 and 06:55 (`night-guard.sh`, window variables `NIGHT_START`/`NIGHT_END`, exit code 75 means pause).
- Runbooks: [backup-restore](../runbooks/backup-restore.md), [disaster-recovery](../runbooks/disaster-recovery.md).

## 9. Observability

Prometheus v2.55.1, Alertmanager v0.27.0, blackbox, node exporter and NATS exporter. Alert rules in `infra/prometheus/rules/`, a Grafana dashboard in `infra/grafana/dashboards` (Grafana is outside Compose). Compose profile `monitoring` (enabled with `MONITORING=on` in the installer). Runbook: [observability](../runbooks/observability.md).

## 10. Tests

| Command | Scope |
| :--- | :--- |
| `pnpm test:unit` | unit tests (vitest) |
| `pnpm test:int` | integration tests |
| `pnpm test:e2e` | end-to-end tests |
| `pnpm test:ops` | operational script tests (`infra/ops/test`) |
| `pnpm lint`, `pnpm typecheck` | static checks |
| `pnpm schemas:check`, `pnpm golden:matrix:check` | schema and golden matrix consistency |
| `pnpm adversarial:*` | adversarial scenarios |

## 11. Installation

`infra/install/install.sh` (manually `infra/bootstrap/bootstrap.sh`): the instance runs as the `acos_app` login (`app_rw`), installs backup and restore-drill timers (`INSTALL_TIMERS`), optionally exports the KEK (`KEK_RECIPIENTS`), creates the first administrator (`ADMIN_LOGIN`) and, with `MONITORING=on`, starts monitoring. Updates: `infra/install/update.sh`, runbook [update](../runbooks/update.md). Config templates: `infra/install/instance.env.example`, `infra/compose/app.env.example`.

## 12. API and MCP

- REST in `apps/core` (Fastify), contracts in `packages/contracts`.
- `apps/mcp-server` (`acos-mcp`): tools include `tasks_list`, `knowledge_query`, `domain_list_modules`, `domain_query`.
- MCP layer in the core: `apps/core/src/mcp`.
- Output Engine: adapters, webhooks, MCP clients and SaaS integrations for driving business systems.

## 13. Repository layout

```
apps/        core, agent-worker, web, mcp-server, studio
packages/    connectors, contracts, crypto, db, guardrails, storage, testing
infra/       bootstrap, compose, grafana, install, nats, ops, pki, postgres, presidio, prometheus
docs/        adr, runbooks, operator, security, marketing, opis, superpowers
tests/       e2e, adversarial
scripts/     repository tooling
```

## 14. ADR and runbook links

ADRs (index: [docs/adr/README.md](../adr/README.md)): [0001](../adr/0001-monorepo-pnpm-typescript.md), [0002](../adr/0002-orm-migrations.md), [0003](../adr/0003-crypto-shredding.md), [0004](../adr/0004-nats-not-source-of-truth.md), [0005](../adr/0005-llm-gateway.md), [0006](../adr/0006-presidio-sidecar.md), [0007](../adr/0007-rules-engine.md), [0008](../adr/0008-ui-in-core.md), [0009](../adr/0009-audit-anchor-store.md), [0010](../adr/0010-chatops-channel.md), [0011](../adr/0011-ksef-source.md), [0012](../adr/0012-first-erp.md), [0013](../adr/0013-org-identity-channels.md), [0014](../adr/0014-podpis-elektroniczny.md), [0015](../adr/0015-blobstore-minio.md), [0016](../adr/0016-k3s-decision.md), [0017](../adr/0017-ksef-export-scheduler.md), [0018](../adr/0018-erp-import-pipeline.md), [0019](../adr/0019-telephony-modes-hmac-metrics.md), [0020](../adr/0020-draft-fallback-subject-i-crypto-shredding.md), [0021](../adr/0021-rejestr-odroczen-fal-38-43.md), [0022](../adr/0022-hwm-vs-ksef-restrict-i-kwarantanna-erp.md), [0023](../adr/0023-kolejnosc-dzialow-i-tryb-draft-fal-47-53.md), [0024](../adr/0024-moduly-dzialowe-fal-48-54.md), [0025](../adr/0025-polityki-akceptacji.md).

Runbooks (`docs/runbooks`, Polish): [agent-photos](../runbooks/agent-photos.md), [audit-anchor](../runbooks/audit-anchor.md), [backup-restore](../runbooks/backup-restore.md), [capacity](../runbooks/capacity.md), [chaos](../runbooks/chaos.md), [db-roles](../runbooks/db-roles.md), [disaster-recovery](../runbooks/disaster-recovery.md), [go-live-agents](../runbooks/go-live-agents.md), [import-1000](../runbooks/import-1000.md), [kill-switch](../runbooks/kill-switch.md), [ksef-erp](../runbooks/ksef-erp.md), [migrations-numbering](../runbooks/migrations-numbering.md), [nats-acl](../runbooks/nats-acl.md), [observability](../runbooks/observability.md), [staging-dell](../runbooks/staging-dell.md), [staging-smoke](../runbooks/staging-smoke.md), [telephony](../runbooks/telephony.md), [update](../runbooks/update.md).

## Web interface (UI v2)

- UI v2 is the only operating mode (the legacy mode has been removed), with a dark theme.
- Main navigation: Dashboard, Office, Inbox, AI Team, Report, Settings and an All modules catalog (60+ module screens).
- Office: a map of departments and agent desks with an agent panel; the AI CEO (Ania) leads the departments.
- Decision Inbox: three risk zones (Critical, Needs attention, Routine), effect preview and source data from the draft.
- Critical items enforce friction: open 2 sections and wait 3 s before approval becomes active. 5 s undo window.
- Shortcuts Alt+J/K/A/E/R and approval batches for routine items.
- The agent hiring wizard (4 steps: Role, Persona, Permissions, Summary) creates a role draft; hiring requires human approval.
- 1000 agent portraits with an AI badge; gamification: company levels and XP.
- The kill switch in the UI requires a reason and confirmation.
- Responsive: bottom navigation on mobile. Accessibility WCAG 2.1/2.2 AA, automated axe check clean.
- CSP without `unsafe-inline`.
- Demo screens use synthetic data only (Medium Company); end-to-end tests sweep the routes.

Caveat: the code still runs in draft mode (approval policies adopted in ADR-0025, implementation per plan) and the system has not been verified on a real company.

## 15. Status and limitations

- Staged implementation in waves; current state in [.ai/STATUS.md](../../.ai/STATUS.md).
- Dogfooding on real data has not started (the M5 log is empty); only a synthetic script run exists, which is not proof. Business value is not verified.
- KSeF is checked against synthetic recordings, with no live verification.
- No database RLS (see section 3).
- Legal data (data processing agreements with language-model vendors, accreditations) must be completed by the owner; until agreements are recorded, the LLM gateway does not send PII-bearing prompts to external vendors (local model only).
- External security audit: scope and an evidence package for the auditor are prepared (`docs/security`); there is no audit result yet.
