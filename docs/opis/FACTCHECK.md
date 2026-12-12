# Fact-check opisów projektu

Zakres: `README.md` oraz `docs/opis/{PL-dla-nietechnicznych,PL-technicznie,EN-for-non-technical,EN-technical}.md`, stan z 2026-12-09. Weryfikacja odczytem kodu, migracji, ADR i runbooków. Recenzja drugim modelem nie była wykonana; każda pozycja sprawdzona bezpośrednio w repozytorium. Wynik: OK, poprawione, usunięte (lub złagodzone).

| Twierdzenie | Źródło | Wynik |
| :--- | :--- | :--- |
| Migracje sięgają 0599, luki w numeracji | `packages/db/migrations/0599_feature_settings.sql`, runbook migrations-numbering | OK |
| Migracje stosuje runner przy starcie | ADR-0002, `docker-compose.yml` (usługa `migrate`, profil `admin`) | poprawione (osobna usługa migrate, konto admina, checksumy) |
| Biblioteka 418 person | `config/personas/personas.json` (418 pozycji) | OK |
| Node >= 24, pnpm, vitest, eslint, polecenia test:* | `package.json` | OK |
| Postgres 17 + pgvector, NATS 2.10 | `docker-compose.yml` (`pgvector:pg17`, `nats:2.10`) | OK |
| Blob store `minio` to SeaweedFS (S3) | `docker-compose.yml` (komentarz, obraz seaweedfs), ADR-0015 | OK |
| Presidio i brama LLM jako usługi infrastruktury Compose | ADR-0005, ADR-0006 (wewnątrz kontenera `core`, brak osobnych usług) | poprawione |
| Monitoring zawiera Grafanę | `docker-compose.yml` (brak usługi), `infra/grafana/dashboards` (tylko JSON) | poprawione (sam dashboard, Grafana poza Compose) |
| Prometheus v2.55.1, Alertmanager v0.27.0, blackbox, node exporter, exporter NATS | `docker-compose.yml` | OK |
| Profil `monitoring` przez `MONITORING=on` | `infra/install/install.sh` | OK |
| UI Next.js w procesie core (`WEB_DIR`) | ADR-0008, `apps/core/src/web/next.ts` | OK |
| `apps/studio` to narzędzie pomocnicze | `apps/studio/src` (odtwarzacz scenariuszy) | poprawione (doprecyzowane) |
| `acos-mcp`, narzędzia tasks_list, knowledge_query, domain_list_modules, domain_query | `apps/mcp-server/src/{http,control-tools,domain-tools}.ts` | OK |
| Role DB: app_rw, acos_app, app_worker przez GRANT | runbook db-roles, migracje 0570, install.sh | poprawione (acos_app to login w roli app_rw, app_worker osobny login) |
| Brak RLS w bazie | grep migracji (brak `CREATE POLICY`/RLS), komentarz w 0599 | OK |
| Audyt: łańcuch hashy; aplikacja nie może zmieniać wpisów | `0004_audit.sql` (REVOKE UPDATE/DELETE), ADR-0009 | poprawione (REVOKE, kotwica WORM, OTS opcjonalnie; złagodzono "nie da się") |
| Kotwice zewnętrzne WORM | ADR-0009, runbook audit-anchor | OK |
| Crypto-shredding kluczem osoby, KEK przez sops i age | ADR-0003, ADR-0020 | OK |
| Role człowieka viewer, approver, admin, compliance | `apps/core/src/index.ts` | OK |
| WebAuthn dla decyzji wysokiego ryzyka | ADR-0010 (strefa critical lub kwota powyżej progu) | OK |
| E-podpis tylko człowiek, `FORBIDDEN`, `document.sign_denied` | `apps/core/src/documents/sign.ts`, ADR-0014 | OK |
| Szyfrowane kopie "age x3 na produkcji, podpisany manifest" | `go-live-agents.md` (dotyczy jednego hosta), `backup.sh` (podpis opcjonalny `BACKUP_SIGN_KEY`) | poprawione (usunięto "x3 na produkcji", podpis opcjonalny) |
| Off-site backup i test odtwarzania co tydzień | `backup-restore.md`, `acos-restore-drill.timer` (niedziela 11:30), `OFFSITE_REMOTE` opcjonalny | poprawione (złagodzone: opcjonalne, wymaga konfiguracji) |
| RPO 24 h, RTO 4 h | `backup-restore.md`, `disaster-recovery.md` | OK |
| Skrypty ops (backup-run, backup, backup-offsite, restore-test, restore-drill, kek-export, kek-restore, age-rotate) | `infra/ops` | OK |
| Cisza nocna 19:00-06:55, kod 75 | `infra/ops/night-guard.sh` (okno konfigurowalne) | poprawione (domyślne okno, nie twarda reguła) |
| Auto-akredytacja OFF, klasa critical nigdy | `apps/core/src/agents/auto-accreditation.ts`, `settings/features.ts` | OK |
| `agent_manifests` zawiera klasę ryzyka | `0002_org.sql`, `0596_kill_switch_risk_class.sql` (kolumna `agents.risk_class`) | poprawione |
| Klasy ryzyka low, medium, critical | `0596` (CHECK) | OK |
| Przełączniki alert_email, auto_accreditation, offsite_backup, domyślnie OFF | `settings/features.ts`, `0599` | OK |
| API `PUT /api/settings/features/:key` tylko admin, audyt | `settings/feature-routes.ts` | OK |
| `offsite_backup` informacyjny, skrypt go nie czyta; `alert_email` wymaga hasła SMTP | `features.ts`, `feature-setting.sh` | OK |
| Kill switch: endpointy, zakres, powód, admin | runbook kill-switch | OK |
| Cztery oczy dla agenta critical, `kill_switch_cosign` (0597/0598), kod 1 h | runbook, migracje 0597/0598 | OK |
| Alert `KillSwitchEngagedLong` po 4 h, `killswitch-metric.sh`, timer | `infra/prometheus/rules/acos-core.yml`, `acos-killswitch-metric.timer` | OK |
| Flagi KSEF_EXPORT_ENABLED, ERP_IMPORT_ENABLED, ACOS_TELEPHONY_MODE (live + ALLOWED_HOSTS), ACOS_WORKFLOW_ENABLED | `apps/core/src/**`, `index.ts` | OK |
| KSeF eksport 07:00-18:30 Warszawa, zapis idempotentny | `p2p/ksef-export/service.ts`, ADR-0017 | OK |
| Silnik DAG: sagi, retry, kompensacje, tylko draft | `process/workflow.ts`, ADR-0023 | OK |
| Polityki akceptacji (auto, auto_notify, require_approval, presety, podłogi) | ADR-0025, spec i plan z 2026-12-10 | decyzja przyjęta, kod niezaimplementowany (opisy mówią o stanie docelowym i o trybie draft jako stanie obecnym) |
| Moduły działowe z flagą `<MODUL>_ENABLED`, domyślnie wyłączone | `module-flags.ts`, `apps/core/src/*`, nazewnictwo-modulow.md | poprawione (dodano crm, legal, marketing; wzmianka o aliasach) |
| Pakiety branżowe: handel, budownictwo, edukacja, finanse, zdrowie, produkcja, NGO, usługi IT | katalog `industry/*.yaml` (8 plików) | OK |
| Instalator: `acos_app`, INSTALL_TIMERS, KEK_RECIPIENTS, ADMIN_LOGIN, MONITORING | `infra/install/install.sh` | OK |
| `update.sh`, `instance.env.example`, `app.env.example` | `infra/install`, `infra/compose` | OK |
| Pulpit: pasek KPI Revenue/Human Employees/AI Agents/Waiting on Your Yes | `apps/web/src/dashboard/model.ts` (etykiety polskie) | poprawione (podano etykiety z UI) |
| Pulpit: Knowledge Layer, serwery sygnałów, What Interrupts the Loop | `DashboardView.tsx` (brak), audyt założeń A7/A8/A9 | poprawione (opisane jako brak osobnych widoków) |
| Ciemny i jasny motyw | `apps/web/app/globals.css` (`prefers-color-scheme`) | poprawione (zgodnie z motywem systemu) |
| Dogfooding M5 "odbył się" na danych syntetycznych | `docs/dogfood/m5-log.md` (pusty), `m5-dogfooding.md` | poprawione (nie wystartował, tylko skrypt syntetyczny) |
| Na produkcji jeden agent | `go-live-agents.md` (stan z chwili spisania) | poprawione (złagodzone, z przypisaniem do runbooka) |
| Zewnętrzny audyt: audytor niewybrany | `docs/security/audit-scope.md` (szkic zakresu), brak dowodu wyboru | poprawione (usunięto o wyborze audytora) |
| Zdanie o `~/scripts/test-lock.sh` | wewnętrzna praktyka hosta, brak w repo | usunięte |
| Zrzuty: "na razie tylko indeks" | `docs/marketing/screens/INDEX.md` (255 linii, w trakcie prac) | poprawione (nie twierdzimy stanu) |
| Linki i ścieżki w 5 dokumentach | skrypt sprawdzający istnienie plików | OK (brak zerwanych) |
| Brak sekretów, IP, e-maili, loginów, nazw wewnętrznych w opisach | grep po 5 plikach (poza blokiem HUB-AUTO-STATUS) | OK |
| Spójność PL i EN | porównanie zmian w parach | OK |

Uwagi: blok HUB-AUTO-STATUS w README jest generowany automatycznie i nie był edytowany. Inspiracja "53 AI Agents Running a Zero Human Company" pochodzi z materiałów badawczych repo ((dokument roboczy, poza tym repozytorium)), jest to opis koncepcji, nie twierdzenie techniczne.
