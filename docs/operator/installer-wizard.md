# AI Company OS installer wizard

The wizard walks you through installation with short questions and sensible defaults, then calls the existing `install.sh`. It sends nothing externally.

## Requirements

- A Linux server or computer (Debian or Ubuntu is easiest), at least 4 GB RAM and 10 GB of free disk.
- Docker with Compose v2 (2.24 or newer), `git`, `openssl`, `curl`, `jq`, `age-keygen`. The wizard detects what is missing. On Debian and Ubuntu it offers to install packages and Docker from the official repository (after your confirmation). On other systems it prints exact instructions.
- Free ports: the application port and the application port + 2000 (database).
- A user allowed to use Docker. `sudo` is used only when installing packages.

## Run

```bash
bash infra/install/install-wizard.sh
```

Polish is the default; use `--lang en` for English. Help: `--help`.

## What each step does

1. License: shows PolyForm Noncommercial 1.0.0 and the commercial license note (`COMMERCIAL.md`). Nothing is installed without your confirmation.
2. Questions: company name, instance name, port, first admin login, approval preset, department modules, monitoring, offsite backups, AI model key.
3. The approval preset (Full freedom, Balanced, Cautious) is only recorded. You apply it in the `/onboarding` panel. Payments, e-signature, tax filing and data deletion always require human approval.
4. Checks dependencies, ports, disk and memory.
5. Plan: everything that will be done. The wizard changes nothing until you confirm.
6. Writes `instance.env` (no secrets) and `app.env` (holds the model key, mode 600, outside the repository), runs `install.sh`, waits for the application to become healthy.
7. Summary: address, login, one-time admin password (shown once, never logged) and next steps.

The model key is typed without echo and goes only to the instance `app.env`. Without a key the instance runs in demo mode (fake model), which the wizard clearly states. Modules that act externally (sending, KSeF writes, payments) stay off and are not offered.

## Non-interactive modes

```bash
bash infra/install/install-wizard.sh --dry-run                       # plan only, changes nothing
bash infra/install/install-wizard.sh --yes --accept-license --config instance.env
```

The config file uses `KEY=value` lines (example: `infra/install/instance.env.example`). Environment variables take precedence over the file. Pass the model key via `ACOS_LLM_API_KEY` and `ACOS_LLM_MODEL` or `LLM_API_KEY_FILE`, not in a file inside the repository. `--install-deps` agrees to install missing packages (Debian, Ubuntu).

## Re-running

The wizard recognizes an existing instance and offers repair (re-runs `install.sh`, data and secrets are kept) or update (`--update <ref>`, uses `update.sh` with backup and rollback on failure).

## Exit codes

0 success, 2 invalid configuration or license not accepted, 3 missing tools, 4 cancelled, 5 application did not become healthy in time.

## Troubleshooting

- No Docker access: add your user to the `docker` group and log in again.
- Port in use: choose another port; the wizard also checks the database port (port + 2000).
- Application not responding: read `wizard.log` in the instance directory and the container logs, then re-run the wizard (repair is safe).
- Lost admin password: see `docs/operator/rozwiazywanie-problemow.md`.
- No public address: the app listens on `127.0.0.1` only. Use a TLS reverse proxy for network access.
