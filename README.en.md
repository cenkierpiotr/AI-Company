<p align="center"><img src="docs/readme-assets/banner.svg" alt="AI Company OS" width="100%"></p>

**Language / Język:** [🇵🇱 Polski](README.md) · **🇬🇧 English**

<!-- FILM-YT-TOP:START -->
[![Video: AI Company OS](docs/readme-assets/film-miniatura.jpg)](https://youtu.be/_n0QjtwskdQ)

**[Watch the video (8:42)](https://youtu.be/_n0QjtwskdQ)**
<!-- FILM-YT-TOP:END -->

# 🏢 AI Company OS: a team of AI assistants, and you set the rules

**One panel where AI assistants run the day-to-day work of your company, and you decide what they do on their own and where you want to say "yes". Every step stays in the audit trail, and an emergency stop is always within reach.**

![status](https://img.shields.io/badge/status-phased%20implementation-orange) ![mode](https://img.shields.io/badge/mode%20today-draft%20(approval%20policies%3A%20flag%20off%20by%20default)-F9A825) ![TypeScript](https://img.shields.io/badge/TypeScript-Node%2024-3178C6) ![Postgres](https://img.shields.io/badge/Postgres-17%20%2B%20pgvector-336791) ![Docker](https://img.shields.io/badge/Docker-Compose-2496ED) ![WCAG](https://img.shields.io/badge/WCAG-2.2%20AA-5E35B1) ![repo](https://img.shields.io/badge/repo-private-lightgrey)

*The interface is in Polish. Screenshots and GIFs show synthetic data of a fictional company, Medium Company. Agent portraits are synthetic and labelled as AI.*

**Shortcuts:** [Story](#-story-a-tuesday-in-a-company-with-an-ai-team) · [Problem](#-the-problem) · [Solution](#-the-solution) · [Proof](#-proof) · [Security](#-security-and-audit) · [Who it is for](#-who-it-is-for-and-who-it-is-not-yet) · [Film](#-film) · [Technical](#-technical-part) · [FAQ](#-faq) · [Contact](#-next-step)

## 📑 Table of contents

1. [Story: a Tuesday in a company with an AI team](#-story-a-tuesday-in-a-company-with-an-ai-team)
2. [The problem: who really sends the payment](#-the-problem)
3. [What it costs you](#-what-it-costs-you)
4. [The solution: AI works, you set the rules](#-the-solution)
5. [Proof: screenshots and flows](#-proof)
6. [Security and audit](#-security-and-audit)
7. [Who it is for, and who it is not yet](#-who-it-is-for-and-who-it-is-not-yet)
8. [Film](#-film)
9. [Technical part](#-technical-part)
10. [FAQ](#-faq)
11. [Next step](#-next-step)
12. [Documentation](#-documentation)

---

## 🌅 Story: a Tuesday in a company with an AI team

*An illustration of the idea, not a description of a client deployment. The characters are fictional.*

Marta runs a small services company: a dozen or so people, a few dozen clients, a pile of invoices, emails and contracts. Until now her Tuesday went like this: answering client questions from the morning, hunting in the inbox at noon for an invoice nobody can find, and writing offer drafts in the evening because "nobody else will do it the way she does". The company strategy waits for a weekend that never comes.

With AI Company OS her Tuesday looks different. Instead of yet another tool she has **one panel and a team of AI assistants**, each with a role: one for invoices and payments, one for sales and offers, one for customer service, one for contracts and deadlines. Marta sees them in the "Office", like in a real office: who is working, who is waiting, what they finished.

- **In the morning** the customer service assistant has answers ready for yesterday's enquiries. Marta spends a few minutes on the ones she marked as needing her eye, and leaves the rest to the assistant.
- **At noon** the finance assistant matched invoices to orders and prepared a list of payments. Marta set it so that payments above an amount she chose are approved by her, while small settlements go without her.
- **In the afternoon** the sales assistant prepared three offers. Marta amends one, two go out.
- **In the evening** the report shows what was done, what went out on its own, what waited for her approval and why. If something worries her, one button stops an agent, and when needed the whole company.

**The pain:** too much manual work, scattered tools, no certainty about what went outside and who is responsible. **The change:** one panel, assistants in roles, a full trail of every step. **The effect:** the owner returns to steering the company instead of firefighting, and sets the line between what AI does and what they want to see personally.

## 🧭 What AI Company OS is

**AI Company OS is a panel for running a company together with a team of AI assistants.** It gives them roles (finance, sales, HR, legal, customer service and further departments), one place to work, permissions and a memory of what they did. It helps in three ways:

1. **It takes over the volume of work:** emails, invoices, offers, documents, routine tasks.
2. **It gives you control over the boundaries:** you decide where AI acts on its own and where you want to approve.
3. **It leaves evidence:** every event lands in an audit trail you can show an accountant, a client or an authority.

> **Honestly, about the state today.** Human oversight is designed here as **your decision**, not an imposed mode. Configurable **approval policies** (modes: automatic, automatic with notification, approval required; per action category, agent and threshold), presets and a matrix in Settings are **implemented** ([ADR-0025](docs/adr/0025-polityki-akceptacji.md), specification). The `approval_policies` flag is, however, **off by default on existing instances**: they keep the previous draft mode, in which the agent prepares a draft and you approve it, until dogfooding ends. Payments, tax filings and data deletion always require your approval unless you explicitly change that (deletion never).

## 😩 The problem

Picture a Tuesday morning. An AI agent prepared a supplier payment, a client email and a draft contract in one minute. It all looks fine. The question is: **who will actually send it, and who is accountable?**

Most companies adopting AI hit the same three walls:

- **Who really presses "send".** Some tools do too much on their own, others only suggest, and in between is a grey zone where nobody knows what went out on the model's own initiative.
- **Tool chaos.** One assistant for email, another for invoices, a third for hiring, a fourth for legal. Each has its own login, permissions and history. The owner has no single place to see what the whole company is doing.
- **No trail.** When something goes wrong you cannot reconstruct who proposed it, who approved it and on what data. In front of an accountant, a client or an authority you are left with "that is what the system did".

## 💸 What it costs you

This pain has concrete effects, even if nobody counts them as they happen:

- **Owner time.** Instead of steering the company, the owner re-checks everything by hand because they do not trust tools they cannot see.
- **The risk of one mistake.** A payment to the wrong account, an email to the wrong recipient, a document signed by the wrong person. One such case wipes out months of automation savings.
- **Responsibility without evidence.** When an inspection or a client asks "who approved this", there is no record to show.
- **A stalled AI rollout.** Companies without oversight prefer not to use AI for important matters. They pay for the tools and use them for trivia.

## ✅ The solution

**AI Company OS separates the work from the decision to approve, and you set the line between them.** AI assistants work in roles (finance, sales, HR, legal, customer service and further departments). The target is that you choose which action categories go automatically and which wait for your "yes". On existing instances everything with an external effect is still a draft awaiting approval (draft mode) until you turn on the `approval_policies` flag; then you set the boundaries yourself in approval policies.

- 📥 **Decision inbox.** One place for everything waiting on you. Each card shows the recipient and the effect of approving, and cases are split into three zones like a traffic light: critical, attention, routine. Routine is approved in batches.
- 🧑‍💼 **Hiring instead of configuring.** The company starts light and grows by "hiring" roles and agents from a library of 418 personas. Today every hire needs human approval.
- 🧩 **Your own employee.** Missing a role the library does not have? Describe the position and duties, and the HR agent drafts the employee: scope, minimal permissions and approval rules (payments, data deletion and contracts always wait for a human). The draft is only a proposal, you approve it. Off by default ([ADR-0026](docs/adr/0026-wlasny-pracownik-ai-hr.md)).
- 🏢 **Office.** A map of departments and agent desks. You see who is active, idle or waiting for approval, and can pause any agent with one button.
- 🛑 **Stop.** An emergency switch like on a factory floor: agents stop taking new tasks and creating drafts, and interrupted tasks return to the queue.
- 📒 **An audit like a ledger with no torn-out pages.** Every event is written to a hash chain that cannot be quietly rewritten.

**Two things always stay, whatever the settings: the e-signature belongs to humans only, and every step lands in the audit.** An agent that tries to sign is refused, and the attempt lands in the audit. The emergency Stop always works.

## 🖼️ Proof

### Screenshots

Everything below is the real interface on synthetic data.

| | |
| :---: | :---: |
| <img src="docs/readme-assets/01-pulpit.webp" alt="Dashboard with KPI bar" width="100%"><br>**Dashboard:** KPIs and what awaits your approval | <img src="docs/readme-assets/04-skrzynka-decyzji.webp" alt="Decision inbox" width="100%"><br>**Decision inbox:** three risk zones |
| <img src="docs/readme-assets/02-biuro.webp" alt="Office: department map" width="100%"><br>**Office:** departments and agent desks | <img src="docs/readme-assets/03-biuro-panel-agenta.webp" alt="Agent panel" width="100%"><br>**Agent panel:** state, permissions, pause |
| <img src="docs/readme-assets/06-zatrudnij-agenta.webp" alt="Hiring wizard: role" width="100%"><br>**Hiring, step 1:** role | <img src="docs/readme-assets/07-zatrudnij-persona.webp" alt="Hiring wizard: persona" width="100%"><br>**Hiring, step 2:** persona from the library of 418 |
| <img src="docs/readme-assets/08-raport.webp" alt="Report" width="100%"><br>**Report:** what went out, what waits | <img src="docs/readme-assets/09-zespol-ai.webp" alt="AI team" width="100%"><br>**AI team:** who is responsible for what |
| <img src="docs/readme-assets/11-finanse-ksiega.webp" alt="Finance and ledger" width="100%"><br>**Finance and ledger** | <img src="docs/readme-assets/14-compliance.webp" alt="Compliance" width="100%"><br>**Compliance** |
| <img src="docs/readme-assets/15-ustawienia.webp" alt="Settings" width="100%"><br>**Settings:** options off by default (approval policy matrix behind the `approval_policies` flag) | <img src="docs/readme-assets/17-kill-switch.webp" alt="Kill switch" width="100%"><br>**Kill switch** recorded in the audit |

<p align="center">
<img src="docs/readme-assets/01-pulpit-mobile.webp" alt="Dashboard on a phone" width="30%">
<img src="docs/readme-assets/04-skrzynka-decyzji-mobile.webp" alt="Decision inbox on a phone" width="30%">
</p>

*Mobile version: approve cases from your phone.*

### Four roles, four flows

**👔 Owner.** Dashboard with KPIs and the decision inbox. Sets the rules and has the last word wherever they reserve it: accept, reject or amend an agent's proposal.

![Owner flow](docs/readme-assets/flow-wlasciciel.gif)

**🧭 Manager.** The Office with departments, the agent panel and batch approval of routine work, also by keyboard shortcuts. Escalates to the owner whatever is above their level.

![Manager flow](docs/readme-assets/flow-kierownik.gif)

**🧑‍🤝‍🧑 AI HR.** Proposes roles and agents from the library of 418 personas. A four-step wizard (role, persona, permissions, summary) today ends with a request for human approval, not an autonomous decision.

![AI HR flow](docs/readme-assets/flow-ai-hr.gif)

**🧩 Small team and your own employee.** The "Who are you missing?" wizard (four questions, a recommendation, an Apply button) sets approval rules and prepares hiring drafts for four office roles. The "Hire your own role" form creates a minimal-permission draft; approving it sends a request to the Inbox, and the employee is created only after a human decision. Nothing switches on by itself.

**🔧 Administrator.** Settings, switches for optional integrations, agent accreditations, audit and the kill switch.

![Administrator flow](docs/readme-assets/flow-admin.gif)

## 🔐 Security and audit

Control is not an add-on. It is the structure of the system.

- 📝 **You decide what needs your approval.** Every kind of outgoing action (email, payment, filing, publication) has a mode: automatic, automatic with notification, or approval required. See [Approval policies](#-approval-policies) below.
- ✍️ **E-signature for humans only (always).** An agent attempt ends in a refusal and an audit event.
- ⏱️ **Friction on critical matters.** Payments and finance always sit in the critical zone: approval requires a moment of thought (a 3-second countdown) and a look at the data sections. After approving you have 5 seconds to undo.
- 👥 **Two people for the highest risk.** Stopping an agent of the critical risk class requires, in the core, a second person and a code valid for one hour.
- 🔑 **Security key (WebAuthn) as an option.** For remote approval via chat, critical cases and large amounts can also require a key. This is an option to enable.
- 🛑 **Kill switch (always).** Global, per agent or per connector, recorded in the audit.
- 🧾 **Audit with a hash chain (always).** The application has no rights to change or delete records, and the chain head is anchored outside the database.
- 🔒 **Personal data encryption is mandatory.** Every person has their own key. Deleting data destroys the key (crypto-shredding), so the data becomes unreadable in backups too.
- 🙈 **Masking before the model.** Personal data is masked before it reaches the model. The LLM gateway does not send it to a provider without a recorded data processing agreement.
- 🚦 **Agent accreditation is off by default.** Automatic accreditation is an admin option, and a critical-class agent is never accredited automatically.
- 🏷️ **AI content is labelled by default**, and agent portraits are synthetic with an AI label.
- 🧪 **Adversarial tests.** Over 400 attack scenarios. Honestly: they were run against a simulated model that falls for every trap, not against a live model.

### 🎚️ Approval policies

Not every action needs your click. For each action category (internal and external email, payment, tax filing, publication, contracts, hiring, data deletion, operational tasks, knowledge base housekeeping) you pick one of three modes:

- **auto**: the agent acts immediately, and the audit log records the rule that allowed it;
- **auto_notify**: the agent acts and tells you right away;
- **require_approval**: the action waits in the decision inbox for your approval.

Instead of setting everything by hand you can start from a preset: **Full freedom** (the default for new installs, after a consent screen on first run), **Balanced**, or **Cautious** (everything outgoing needs approval, the former draft mode). You edit the category and mode matrix in Settings, in the Approvals panel. Policies can be narrowed to an agent or an amount threshold, and every change needs the admin role and a reason and is written to the audit log. Agents have no write path to policies.

Hard floors that no preset or setting can switch off:

- **Data deletion** always requires approval, because destroying the key (crypto-shredding) is irreversible.
- **E-signature is performed by a human only.** An agent attempt ends in a refusal and an audit event.
- **Payments and filings** require approval by default, even in the Full freedom preset. You can enable auto only after a separate, explicit confirmation of the legal consequences, and daily limits still apply.
- The kill switch, quarantine of untrusted content, bank account substitution protection, the hash-chained audit log and rate limits always apply, also in auto mode.

Rollout status: the mechanism is implemented, and the `approval_policies` flag is off by default on existing instances (they keep the previous approve-everything behaviour) until dogfooding ends. Decision: [ADR-0025](docs/adr/0025-polityki-akceptacji.md), runbook: [approval-policies](docs/runbooks/approval-policies.md).

### 🧑‍💼 AI support for the boss (small crew)

A boss without a team does not have to handle all the paperwork alone. The preset recommends a small crew of AI staff:

- **Boss assistant**: mail, calendar, reminders, a morning digest of the day;
- **Documents and contracts secretary**: sorts documents, prepares drafts and keeps the list of contracts awaiting signature;
- **Invoice flow clerk**: recognises invoices and prepares them for your approval;
- **Reception**: qualifies inquiries and proposes meeting slots.

The "which AI employee are you missing" wizard asks four yes/no questions (mail and deadlines, documents and contracts, invoices to approve, inquiries and meetings) and recommends a crew.

Payments, data deletion and e-signing always wait for a human. The preset only recommends: it never switches anything on by itself, and you change approval settings in the Approvals panel.

Decision: [ADR-0027](docs/adr/0027-preset-ai-wsparcie-szefa.md), specification: AI support for the boss preset. Flag: `SMALL_TEAM_ENABLED` (off by default).

## 🎯 Who it is for, and who it is not yet

**It is for you if:**

- you run a small or medium company and want AI to take over the volume of work while you set where you want to approve,
- you need one place that shows all assistants, their permissions and what awaits approval,
- you must be able to show who proposed and who approved,
- you are a technical team building your own rollout on a ready, auditable foundation.

**Not yet for you if:**

- you are looking for a finished product for tomorrow: this is **phased implementation**,
- you want AI to send emails and payments on its own already today: existing instances run draft mode by default, and approval policies (choosing what goes automatically) sit behind the `approval_policies` flag, off by default.

**Honest status:**

- Existing instances run in **draft mode** by default: department modules and integrations are off by default, and outgoing actions are drafts awaiting approval. **Configurable approval policies are implemented, but the `approval_policies` flag is off by default on existing instances until dogfooding ends.**
- The demo runs on **synthetic data**. The system has **not yet been verified on a real company**, and the business value is not confirmed.
- KSeF (the Polish e-invoicing system) was tested only on synthetic recordings, with no live verification.
- External security audit: scope and auditor package are ready, there is no result yet.
- The database does not use RLS (isolation through roles and grants). This is an open decision on the roadmap.
- Data processing agreements with model providers and accreditations are filled in by the company owner.

## 🎬 Film

<!-- FILM-YT-SECTION:START -->
[![Video: AI Company OS](docs/readme-assets/film-miniatura.jpg)](https://youtu.be/_n0QjtwskdQ)

The film (about 9 minutes) shows the system in action: from the decision inbox, through hiring an agent, to the kill switch and the audit. [Watch on YouTube](https://youtu.be/_n0QjtwskdQ). Product page and materials: [piotr.cenkier.pl/aplikacje/ai-company-os](https://piotr.cenkier.pl/aplikacje/ai-company-os).
<!-- FILM-YT-SECTION:END -->

## 🧰 Technical part

For those who want to look under the hood. The non-technical part ends here.

### Architecture

![AI Company OS architecture](docs/readme-assets/architecture.svg)

A pnpm monorepo in TypeScript (Node >= 24, [ADR-0001](docs/adr/0001-monorepo-pnpm-typescript.md)). Postgres is the source of truth; NATS delivers events and tasks but does not store the truth ([ADR-0004](docs/adr/0004-nats-not-source-of-truth.md)). The LLM gateway and Presidio run in the `core` container ([ADR-0005](docs/adr/0005-llm-gateway.md), [ADR-0006](docs/adr/0006-presidio-sidecar.md)); rules are executed by a rules engine ([ADR-0007](docs/adr/0007-rules-engine.md)).

### Stack

| Layer | Technology |
| :--- | :--- |
| Language, tooling | TypeScript, Node >= 24, pnpm, vitest, eslint |
| Server | Fastify (`apps/core`), Next.js UI in the same process ([ADR-0008](docs/adr/0008-ui-in-core.md)) |
| Database | Postgres 17 with pgvector, plain SQL and postgres.js, no ORM ([ADR-0002](docs/adr/0002-orm-migrations.md)) |
| Events | NATS 2.10 JetStream |
| Blobs | S3-compatible store (the `minio` service, actually SeaweedFS, [ADR-0015](docs/adr/0015-blobstore-minio.md)) |
| Monitoring (`monitoring` profile) | Prometheus, Alertmanager, blackbox, node exporter, NATS exporter; Grafana dashboard in `infra/grafana` |
| Runtime | Docker Compose (`infra/compose`), installer in `infra/install` |

Apps (`apps/`): `core`, `agent-worker`, `web`, `mcp-server` (`acos-mcp`), `studio`. Packages (`packages/`): `connectors`, `contracts`, `crypto`, `db`, `guardrails`, `storage`, `testing`.

### Department modules

Every module (`apps/core/src/<dept>`) has a `<MODULE>_ENABLED` flag, off by default (only `1` enables it), runs in draft mode with fake ports and today leaves outgoing actions as drafts awaiting approval ([ADR-0023](docs/adr/0023-kolejnosc-dzialow-i-tryb-draft-fal-47-53.md), [ADR-0024](docs/adr/0024-moduly-dzialowe-fal-48-54.md)).

Modules: agile, authorities, bhp-esg, bi, board, budgeting, change-mgmt, collections, controls, crm, facilities, group, hr, industry, insurance, internal-audit, investor-relations, isms, itsm, knowledge-mgmt, lean-sixsigma, ledger, legal, logistics, maintenance, marketing, payroll, pmo, policies, portals, pr-comms, procurement, production, profiles, projects, qms, r-and-d, risk, sales-invoicing, service-billing, small-team, strategy, support.

| Feature | Flag | Default | ADR |
| :--- | :--- | :--- | :--- |
| KSeF package export (scheduled, 07:00-18:30 Warsaw time, idempotent writes) | `KSEF_EXPORT_ENABLED=1` | off | [ADR-0017](docs/adr/0017-ksef-export-scheduler.md) |
| ERP import (pipeline with retries, limits and dedup) | `ERP_IMPORT_ENABLED` | off | [ADR-0018](docs/adr/0018-erp-import-pipeline.md) |
| SIP/SMS telephony (draft/live, HMAC, DLR, metrics) | `ACOS_TELEPHONY_MODE=live` plus `ACOS_TELEPHONY_ALLOWED_HOSTS` | `draft` | [ADR-0019](docs/adr/0019-telephony-modes-hmac-metrics.md) |
| Process DAG engine (sagas, retries, timeouts, compensation; draft only) | `ACOS_WORKFLOW_ENABLED=1` | off | [ADR-0023](docs/adr/0023-kolejnosc-dzialow-i-tryb-draft-fal-47-53.md) |
| "AI support for the boss" preset and staffing wizard (recommendations only, switches nothing on by itself) | `SMALL_TEAM_ENABLED=1` | off | [ADR-0027](docs/adr/0027-preset-ai-wsparcie-szefa.md) |

Switches in the `/ustawienia` panel (API `PUT /api/settings/features/:key`, admin only, audited, migration 0599): `alert_email`, `auto_accreditation`, `offsite_backup` (informational for now). All off by default. Full variable list: [environment variables](docs/operator/zmienne-srodowiskowe.md), checklist: [integration checklist](docs/operator/checklista-integracji.md).

### Data model

- Migrations in `packages/db/migrations` (up to `0599_feature_settings.sql`), forward-only, with checksums: changing an applied file fails, so you add new files.
- Key tables: `audit_log` (hash chain), `agent_manifests`, `agent_accreditations`, `kill_switch_cosign`, `feature_settings`. An agent's risk class is `agents.risk_class` (`low`, `medium`, `critical`).
- Vectors (pgvector) power the Knowledge Layer.

### Security, technically

- **DB roles:** `acos_app` (application login, member of `app_rw`) and `app_worker` (separate secret); migrations run under a separate admin account ([db-roles](docs/runbooks/db-roles.md)).
- **RLS:** not used. Isolation comes from roles, GRANTs and application logic. RLS is an open recommendation, not an existing feature.
- **CSP** without `unsafe-inline`; axe test with no WCAG 2.1/2.2 AA violations.
- **Audit:** hash chain, the application role has no UPDATE/DELETE, the chain head is anchored outside Postgres (local WORM store, optionally OpenTimestamps; [audit-anchor](docs/runbooks/audit-anchor.md), [ADR-0009](docs/adr/0009-audit-anchor-store.md)).
- **Cryptography:** crypto-shredding by destroying a person's key ([ADR-0003](docs/adr/0003-crypto-shredding.md)); KEK managed with sops and age.
- **Authentication:** roles viewer, approver, admin, compliance; WebAuthn in the ChatOps channel ([ADR-0010](docs/adr/0010-chatops-channel.md)).
- **E-signature:** humans only ([ADR-0014](docs/adr/0014-podpis-elektroniczny.md)); an agent attempt ends in `FORBIDDEN` and a `document.sign_denied` event.
- **Kill switch:** `POST /admin/kill-switch`, global, agent or connector scope; for the `critical` class a second person's co-signature (one-time code, 1 h), alert `KillSwitchEngagedLong` after 4 h ([kill-switch](docs/runbooks/kill-switch.md)).
- **Network:** NATS ACL ([nats-acl](docs/runbooks/nats-acl.md)), certificates (`infra/ops/rotate-certs.sh`).

### Quick install

One command: the wizard asks a few short questions, checks requirements and runs the installation. It sends nothing externally.

```bash
bash infra/install/install-wizard.sh --lang en
```

Dry run without changes: `--dry-run`. Details: [wizard guide](docs/operator/installer-wizard.md).

### Getting started

Install with `infra/install/install.sh` (manually `infra/bootstrap/bootstrap.sh`). The instance runs on the `acos_app` login, installs backup and restore-drill timers (`INSTALL_TIMERS`), optionally exports the KEK (`KEK_RECIPIENTS`), creates the first administrator (`ADMIN_LOGIN`) and, with `MONITORING=on`, starts monitoring ([observability](docs/runbooks/observability.md)). Config templates: `infra/install/instance.env.example`, `infra/compose/app.env.example`.

### Tests

| Command | Scope |
| :--- | :--- |
| `pnpm test:unit` | unit tests (vitest) |
| `pnpm test:int` | integration tests |
| `pnpm test:e2e` | end-to-end tests |
| `pnpm test:ops` | operations script tests (`infra/ops/test`) |
| `pnpm lint`, `pnpm typecheck` | static checks |
| `pnpm schemas:check`, `pnpm golden:matrix:check` | schema and golden matrix consistency |
| `pnpm adversarial:*` | adversarial scenarios |

### Deploy, backups and rollback

- Update: `infra/install/update.sh <git-ref>` ([update](docs/runbooks/update.md)): backup before the change, switch to the ref, build, migrations. On failure the script returns to the previous commit and starts the old images. If a migration changed the schema before the failure, data is restored from the backup. Test: `bash infra/install/test/update-rollback.sh`.
- Backups encrypted with age, optional signed checksum manifest; targets RPO 24 h and RTO 4 h; restore test when the key is configured ([backup-restore](docs/runbooks/backup-restore.md), [disaster-recovery](docs/runbooks/disaster-recovery.md)).
- Operations scripts do not start between 19:00 and 06:55 by default (`night-guard.sh`, exit code 75 = pause).

### API and MCP

REST in `apps/core` (Fastify), contracts in `packages/contracts`. `apps/mcp-server` (`acos-mcp`) exposes tools such as `tasks_list`, `knowledge_query`, `domain_list_modules`, `domain_query`. Output Engine: adapters, webhooks, MCP clients and SaaS integrations.

### IN/OUT connectors

Status of all connectors: **built to the documentation, not verified live**. Clients and contract tests are based on examples from the providers' official documentation; nothing has been sent to a real service. Every connector is off by default (only the flag set to `=1` enables it), works in draft mode, and execution requires a gate and a reference to a human decision. Details: [docs/connectors/README.md](docs/connectors/README.md), [process matrix](docs/connectors/MACIERZ-PROCESOW.md).

| Connector | Direction | Flag | Processes |
|---|---|---|---|
| [bank-draft](docs/connectors/bank-draft.md) | OUT | `ACOS_BANK_DRAFT_ENABLED` | p2p, payroll-monthly |
| [bank-exec](docs/connectors/bank-exec.md) | OUT | `ACOS_BANK_EXEC_ENABLED` | p2p, payroll-monthly |
| [bank-statements](docs/connectors/bank-statements.md) | IN | `ACOS_BANK_STATEMENTS_ENABLED` | order-to-cash, collections, accounting-close |
| [calendar](docs/connectors/calendar.md) | IN/OUT | `ACOS_CALENDAR_ENABLED` | investor-relations |
| [carrier-dhl-ups](docs/connectors/carrier-dhl-ups.md) | OUT | `ACOS_CARRIER_DHLUPS_ENABLED` | logistics-fulfilment |
| [carrier-dpd-gls](docs/connectors/carrier-dpd-gls.md) | OUT | `ACOS_CARRIER_DPDGLS_ENABLED` | logistics-fulfilment |
| [carrier-inpost](docs/connectors/carrier-inpost.md) | OUT | `ACOS_CARRIER_INPOST_ENABLED` | logistics-fulfilment |
| [crm-saas](docs/connectors/crm-saas.md) | IN/OUT | `ACOS_CRM_SAAS_ENABLED` | sales-lead, crm-data-hygiene, support-ticket, itsm-change |
| [edeklaracje](docs/connectors/edeklaracje.md) | OUT | `ACOS_EDEKLARACJE_ENABLED` | authority-filing |
| [erp-extra](docs/connectors/erp-extra.md) | OUT | `ACOS_ERP_EXTRA_ENABLED` | order-to-cash, service-billing-invoice-draft |
| [erp-read](docs/connectors/erp-read.md) | IN | `ACOS_ERP_READ_ENABLED` | order-to-cash, collections, accounting-close, p2p |
| [esign](docs/connectors/esign.md) | OUT | `ACOS_ESIGN_ENABLED` | legal-contract, board-resolution, hr-recruitment |
| [gus](docs/connectors/gus.md) | IN | `ACOS_GUS_ENABLED` | company-profile, sales-lead, p2p |
| [helpdesk-saas](docs/connectors/helpdesk-saas.md) | IN/OUT | `ACOS_HELPDESK_SAAS_ENABLED` | support-ticket, itsm-change, sales-lead, crm-data-hygiene |
| [imap-in](docs/connectors/imap-in.md) | IN | `ACOS_IMAP_IN_ENABLED` | p2p, sales-lead, support-ticket |
| [jpk](docs/connectors/jpk.md) | OUT | `ACOS_JPK_ENABLED` | authority-filing |
| [ksef-write](docs/connectors/ksef-write.md) | OUT | `ACOS_KSEF_WRITE_ENABLED` | order-to-cash |
| [messengers](docs/connectors/messengers.md) | OUT | `ACOS_MESSENGERS_ENABLED` | order-to-cash, collections |
| [payments-pl](docs/connectors/payments-pl.md) | OUT | `ACOS_PAYMENTS_PL_ENABLED` | order-to-cash, collections |
| [payments-stripe](docs/connectors/payments-stripe.md) | OUT | `ACOS_PAYMENTS_STRIPE_ENABLED` | order-to-cash, collections |
| [publish](docs/connectors/publish.md) | OUT | `ACOS_PUBLISH_ENABLED` | marketing-campaign, press-release, knowledge-publish, policies-publish |
| [registries](docs/connectors/registries.md) | IN/OUT | `ACOS_REGISTRIES_ENABLED` | company-profile |
| [shop-market](docs/connectors/shop-market.md) | IN/OUT | `ACOS_SHOP_MARKET_ENABLED` | order-to-cash, logistics-fulfilment |
| [shop-oss](docs/connectors/shop-oss.md) | IN/OUT | `ACOS_SHOP_OSS_ENABLED` | order-to-cash, logistics-fulfilment |
| [sms-gateway](docs/connectors/sms-gateway.md) | OUT | `ACOS_SMS_GATEWAY_ENABLED` | order-to-cash, collections |
| [storage-ext](docs/connectors/storage-ext.md) | IN/OUT | `ACOS_STORAGE_EXT_ENABLED` | legal-contract, board-resolution, hr-recruitment, knowledge-publish |
| [vies](docs/connectors/vies.md) | IN | `ACOS_VIES_ENABLED` | p2p, order-to-cash, company-profile |
| [whitelist](docs/connectors/whitelist.md) | IN | `ACOS_WHITELIST_ENABLED` | p2p, collections, company-profile |
| [zus](docs/connectors/zus.md) | IN | `ACOS_ZUS_ENABLED` | payroll-monthly, authority-filing |

Receiving inbound webhooks is enabled by `ACOS_WEBHOOKS_IN_ENABLED=1` ([webhooks-in](docs/connectors/webhooks-in.md)).

### Roadmap

- [x] Configurable approval policies (action category x agent x threshold x mode, presets Full freedom, Balanced, Cautious): implemented, the `approval_policies` flag is off by default on existing instances until dogfooding ends ([ADR-0025](docs/adr/0025-polityki-akceptacji.md), specification).
- [ ] Dogfooding on real data (log M5) and verification of business value.
- [ ] Live KSeF verification (today: synthetic recordings).
- [ ] External security audit result and any fixes ([docs/security](docs/security)).
- [ ] Decision on database RLS.
- [ ] Dedicated views for signal servers and What Interrupts the Loop (today only the Knowledge Layer backend).
- [ ] Further waves of department modules (plans).

Architecture: ADR-0001..0024 ([index](docs/adr/README.md)). The migration chain reaches 0599 (numbering gaps: [migrations-numbering](docs/runbooks/migrations-numbering.md)).

## ❓ FAQ

**Does AI sign documents or send payments?**
The electronic signature is made by a human only, always. Today the agent prepares a draft payment or email and you approve it. In approval policies you choose what may go automatically (once the `approval_policies` flag is on, off by default on existing instances).

**What if an agent does something worrying?**
You pause it with one button or use Stop for the whole system. Agents stop taking new tasks and creating drafts.

**Is it production ready?**
Not yet. It is phased implementation. There is no verification on a real company, business value is not confirmed, and the external audit has no result. You can watch the demo and judge the approach.

**What is off by default?**
Optional integrations, department modules, automatic accreditation and email alerts. On existing instances everything runs in draft mode by default; choosing automatic mode per action category sits behind the `approval_policies` flag.

**Is the data in the screenshots real?**
No. It is the fictional company Medium Company, and agent portraits are synthetic and labelled as AI.

**What about personal data?**
It is encrypted by mandatory design, each person has a separate key, and it is masked before the model. Deleting a person's data destroys their key.

**Does it replace people?**
No. AI carries the volume of work, and humans set the rules, own judgment and choose what they want to approve.

**Do I need technical knowledge to use it?**
Not for daily work: the dashboard, decision inbox and office are for owners and managers. Installation and configuration are a task for a technical person.

## 📄 License

![license](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue) ![trial](https://img.shields.io/badge/company%20trial-6%20months-2E7D32)

- **Free, no time limit:** noncommercial use (personal, research, educational, nonprofit and public organizations) under [PolyForm Noncommercial 1.0.0](LICENSE).
- **Companies:** free 6-month trial from first launch, to evaluate it in your company (internal use, no resale).
- **After the trial:** a commercial license is required. Terms and contact: [COMMERCIAL.md](COMMERCIAL.md), form at [piotr.cenkier.pl](https://piotr.cenkier.pl).

*This is not legal advice; the texts need review by a lawyer.*

## 📞 Next step

- <!-- FILM-YT-CTA:START -->🎬 [Watch the video](https://youtu.be/_n0QjtwskdQ) (8:42).<!-- FILM-YT-CTA:END -->
- 🌐 Meet the product on its page: **[piotr.cenkier.pl/aplikacje/ai-company-os](https://piotr.cenkier.pl/aplikacje/ai-company-os)**.
- ✉️ Want to talk about a rollout or a pilot on your own data? Write through the contact form at [piotr.cenkier.pl](https://piotr.cenkier.pl).

## 📚 Documentation

| Audience | Polish | English |
| :--- | :--- | :--- |
| Non-technical readers | [PL dla nietechnicznych](docs/opis/PL-dla-nietechnicznych.md) | [EN for non-technical](docs/opis/EN-for-non-technical.md) |
| Engineers | [PL technicznie](docs/opis/PL-technicznie.md) | [EN technical](docs/opis/EN-technical.md) |

Screenshot index: [docs/marketing/screens/INDEX.md](docs/marketing/screens/INDEX.md). Architecture decisions: [docs/adr/README.md](docs/adr/README.md). Runbooks: `docs/runbooks/`.
