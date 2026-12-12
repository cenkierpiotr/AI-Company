#!/usr/bin/env bash
# E2E instalatora na atrapach (bez Dockera): kroki, idempotencja, czas < 60 min, brak sekretow w env,
# cisza nocna wylaczona domyslnie i wymuszona przy NIGHT_MODE=on.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=infra/install/test/lib.sh
. "$HERE/lib.sh"
fail=0
bad() { echo "BŁĄD: $*" >&2; fail=1; }

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
setup_stubs "$tmp"
export PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/docker.log"
: > "$DOCKER_LOG"
root="$tmp/inst"

t0=$(date +%s)
install_inst "$root" firma-a 3101 >"$tmp/out" 2>&1 || bad "install zakończył się błędem: $(cat "$tmp/out")"
dt=$(( $(date +%s) - t0 ))
[ "$dt" -lt 3600 ] || bad "instalacja trwała $dt s (limit 3600)"
grep -q 'install: OK' "$tmp/out" || bad 'brak komunikatu OK'

d="$root/firma-a"
for f in secrets/postgres_password secrets/nats_core_password secrets/nats_worker_password secrets/agent_service_token secrets/age.key secrets/age.pub compose.env agent_id .installed; do
  [ -s "$d/$f" ] || bad "brak $f"
done
[ "$(stat -c %a "$d/secrets")" = 700 ] || bad 'secrets/ powinno mieć 700'
grep -q 'compose -p acos-firma-a' "$DOCKER_LOG" || bad 'compose nie używa projektu acos-firma-a'
grep -q -- 'run --rm --build -T migrate$' "$DOCKER_LOG" || bad 'brak kroku migracji (profil admin)'
grep -q -- 'run --rm --build -T migrate provision-app-role' "$DOCKER_LOG" || bad 'brak provisioningu acos_app'
[ -s "$d/secrets/acos_app_password" ] || bad 'brak sekretu acos_app_password'
grep -qx 'ACOS_DB_APP_USER=acos_app' "$d/compose.env" || bad 'compose.env bez ACOS_DB_APP_USER'
grep -qx 'ACOS_DB_WORKER_USER=acos_app_worker' "$d/compose.env" || bad 'compose.env bez ACOS_DB_WORKER_USER (P1-3)'
grep -qx "ACOS_DB_APP_PASSWORD_FILE=$d/secrets/acos_app_password" "$d/compose.env" || bad 'compose.env bez ACOS_DB_APP_PASSWORD_FILE'
# Kolejnosc: provisioning roli przed startem core (core loguje sie jako acos_app).
ln_prov=$(grep -n 'provision-app-role' "$DOCKER_LOG" | head -1 | cut -d: -f1)
ln_core=$(grep -n -- '--wait --wait-timeout 180$' "$DOCKER_LOG" | head -1 | cut -d: -f1)
[ -n "$ln_prov" ] && [ -n "$ln_core" ] && [ "$ln_prov" -lt "$ln_core" ] || bad 'provisioning roli musi poprzedzac start core'
grep -q -- 'migrate register-service-agent' "$DOCKER_LOG" || bad 'brak rejestracji agenta serwisowego'
grep -q "AGENT_ID=$(cat "$d/agent_id")" "$DOCKER_LOG" || bad 'rejestracja agenta bez AGENT_ID'
grep -q 'service-token-cli' "$DOCKER_LOG" || bad 'brak wydania tokenu serwisowego'
grep -Eq '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' "$d/secrets/agent_service_token" || bad 'agent_service_token nie jest JWT'
grep -q 'restart agent-worker' "$DOCKER_LOG" || bad 'brak restartu workera po wydaniu tokenu'
ln_reg=$(grep -n 'register-service-agent' "$DOCKER_LOG" | head -1 | cut -d: -f1)
[ -n "$ln_reg" ] && [ "$ln_reg" -lt "$ln_core" ] || bad 'rejestracja agenta musi poprzedzac start core'
grep -q -- '--profile docs' "$DOCKER_LOG" || bad 'brak profilu docs (MinIO) w instalacji'
grep -qx 'MINIO_ENDPOINT=minio:9000' "$d/app.env" || bad 'app.env bez MINIO_ENDPOINT'
grep -qx "MINIO_ACCESS_KEY=$(cat "$d/secrets/minio_root_user")" "$d/app.env" || bad 'app.env bez MINIO_ACCESS_KEY'
[ "$(stat -c %a "$d/app.env")" = 600 ] || bad 'app.env powinno miec 600'
[ "$(grep -c '^MINIO_ENDPOINT=' "$d/app.env")" = 1 ] || bad 'MINIO_ENDPOINT zdublowany po ponownym install'
grep -q -- '--profile monitoring' "$DOCKER_LOG" && bad 'monitoring wlaczony bez MONITORING=on'
grep -q 'admin-cli' "$DOCKER_LOG" && bad 'bootstrap admina bez ADMIN_LOGIN'

# compose.env zawiera wyłącznie ścieżki do sekretów, nie ich wartości.
pw=$(cat "$d/secrets/postgres_password")
grep -q "$pw" "$d/compose.env" && bad 'wartość sekretu w compose.env'

# Idempotencja: drugi przebieg nie zmienia sekretów ani AGENT_ID.
sum1=$(cat "$d"/secrets/* "$d/agent_id" | sha256sum)
install_inst "$root" firma-a 3101 >/dev/null 2>&1 || bad 'drugi install nie przeszedł'
sum2=$(cat "$d"/secrets/* "$d/agent_id" | sha256sum)
[ "$sum1" = "$sum2" ] || bad 'install nie jest idempotentny (sekrety się zmieniły)'

aw=$(cat "$d/secrets/acos_app_password")
grep -q "$aw" "$d/compose.env" && bad 'haslo acos_app w compose.env'

# P1-A: osobny sekret workera (inny niz acos_app_password), waski worker.env bez MINIO_*/LLM_ANTHROPIC_*.
[ -s "$d/secrets/acos_worker_password" ] || bad 'brak sekretu acos_worker_password'
[ "$(cat "$d/secrets/acos_worker_password")" != "$(cat "$d/secrets/acos_app_password")" ] || bad 'haslo workera rowne hasłu acos_app'
grep -qx "ACOS_DB_WORKER_PASSWORD_FILE=$d/secrets/acos_worker_password" "$d/compose.env" || bad 'compose.env bez ACOS_DB_WORKER_PASSWORD_FILE'
grep -qx "ACOS_WORKER_ENV_FILE=$d/worker.env" "$d/compose.env" || bad 'compose.env bez ACOS_WORKER_ENV_FILE'
grep -Eq '^(MINIO_|LLM_ANTHROPIC_|ACOS_WEBHOOK|SMTP)' "$d/worker.env" && bad 'worker.env zawiera sekrety spoza zakresu workera'
grep -qx 'ACOS_COMPOSE_PROFILES=core,docs' "$d/compose.env" || bad 'compose.env bez ACOS_COMPOSE_PROFILES=core,docs'

# P1-D: anthropic bez kluczy core = odmowa; ACOS_LLM_API_KEY/MODEL sa mapowane na LLM_ANTHROPIC_*; openai-compatible wymaga ROUTE=direct.
mkdir -p "$root/llm-a"; printf 'ACOS_LLM_PROVIDER=anthropic\n' > "$root/llm-a/app.env"
install_inst "$root" llm-a 3120 ACOS_LLM_ALLOW_FAKE=0 >"$tmp/o-llm1" 2>&1 && bad 'anthropic bez kluczy powinien byc odrzucony'
grep -q 'LLM_ANTHROPIC_API_KEY' "$tmp/o-llm1" || bad 'brak komunikatu o LLM_ANTHROPIC_*'
printf 'ACOS_LLM_PROVIDER=anthropic\nACOS_LLM_API_KEY=sk-test\nACOS_LLM_MODEL=m-1\n' > "$root/llm-a/app.env"
install_inst "$root" llm-a 3120 ACOS_LLM_ALLOW_FAKE=0 >"$tmp/o-llm2" 2>&1 || bad "anthropic z mapowaniem: $(cat "$tmp/o-llm2")"
grep -qx 'LLM_ANTHROPIC_API_KEY=sk-test' "$root/llm-a/app.env" || bad 'brak zmapowanego LLM_ANTHROPIC_API_KEY'
grep -qx 'LLM_ANTHROPIC_MODEL=m-1' "$root/llm-a/app.env" || bad 'brak zmapowanego LLM_ANTHROPIC_MODEL'
grep -q 'ACOS_LLM_API_KEY' "$root/llm-a/worker.env" && bad 'klucz LLM w worker.env przy trasie auto'
printf 'ACOS_LLM_PROVIDER=openai-compatible\nACOS_LLM_API_KEY=k\nACOS_LLM_MODEL=m\n' > "$root/llm-a/app.env"
install_inst "$root" llm-a 3120 ACOS_LLM_ALLOW_FAKE=0 >"$tmp/o-llm3" 2>&1 && bad 'openai-compatible bez ROUTE=direct powinien byc odrzucony'
printf 'ACOS_LLM_ROUTE=direct\n' >> "$root/llm-a/app.env"
install_inst "$root" llm-a 3120 ACOS_LLM_ALLOW_FAKE=0 >"$tmp/o-llm4" 2>&1 || bad "openai-compatible z ROUTE=direct: $(cat "$tmp/o-llm4")"
grep -qx 'ACOS_LLM_API_KEY=k' "$root/llm-a/worker.env" || bad 'przy direct worker.env powinien miec klucz LLM'

# Opcje: monitoring, pierwszy admin, timery systemd, eksport KEK.
: > "$DOCKER_LOG"
sd="$tmp/systemd"; mkdir -p "$sd"
printf '#!/usr/bin/env bash\necho "$*" >> "%s/systemctl.log"\n' "$tmp" > "$tmp/bin/systemctl"; chmod +x "$tmp/bin/systemctl"
age-keygen -o "$tmp/kek.key" >/dev/null 2>&1
rcp=$(age-keygen -y "$tmp/kek.key")
install_inst "$root" firma-m 3105 MONITORING=on ADMIN_LOGIN=szef INSTALL_TIMERS=on SYSTEMD_DIR="$sd" \
  KEK_RECIPIENTS="$rcp,$rcp" OFFSITE_REMOTE=s3acos:b/acos >"$tmp/o2" 2>&1 || bad "install z opcjami: $(cat "$tmp/o2")"
grep -q -- '--profile monitoring' "$DOCKER_LOG" || bad 'brak profilu monitoring'
grep -q 'ACOS_BOOTSTRAP_ADMIN_LOGIN=szef core node dist/bootstrap/admin-cli.js' "$DOCKER_LOG" || bad 'brak bootstrapu admina'
dm="$root/firma-m"
grep -qx "ACOS_METRICS_TOKEN_FILE=$dm/secrets/metrics_token" "$dm/compose.env" || bad 'brak ACOS_METRICS_TOKEN_FILE'
for u in acos-backup-firma-m.service acos-backup-firma-m.timer acos-restore-drill-firma-m.service acos-restore-drill-firma-m.timer; do
  [ -s "$sd/$u" ] || bad "brak jednostki $u"
done
grep -q "ExecStart=$REPO/infra/ops/backup-run.sh" "$sd/acos-backup-firma-m.service" || bad 'ExecStart bez sciezki repo'
grep -q "ACOS_BACKUP_ENV=$dm/backup.env" "$sd/acos-backup-firma-m.service" || bad 'brak ACOS_BACKUP_ENV instancji'
grep -q 'Unit=acos-backup-firma-m.service' "$sd/acos-backup-firma-m.timer" || bad 'timer wskazuje zla jednostke'
grep -q 'enable --now acos-backup-firma-m.timer' "$tmp/systemctl.log" || bad 'timer backupu nie wlaczony'
grep -q 'restore-drill-firma-m.timer' "$tmp/systemctl.log" && bad 'drill wlaczony bez AGE_IDENTITY'
[ "$(stat -c %a "$dm/backup.env")" = 600 ] || bad 'backup.env powinno miec 600'
grep -qx "OFFSITE_REMOTE=s3acos:b/acos" "$dm/backup.env" || bad 'brak OFFSITE_REMOTE w backup.env'
grep -q 'ACOS_ALLOW_NO_OFFSITE' "$dm/backup.env" && bad 'ACOS_ALLOW_NO_OFFSITE mimo off-site'
grep -qF "$(cat "$dm/secrets/postgres_password")" "$dm/backup.env" && bad 'haslo w backup.env'
grep -qx 'REQUIRE_BLOBS=1' "$dm/backup.env" || bad 'backup.env bez REQUIRE_BLOBS (P1-C)'
grep -qx 'BLOBS_DOCKER_NETWORK=acos-firma-m_storage' "$dm/backup.env" || bad 'backup.env bez BLOBS_DOCKER_NETWORK'
# P1-E: istniejacy backup.env bez BLOBS_*: install dopisuje brakujace klucze, nie rusza wartosci operatora, drugi przebieg nic nie zmienia.
grep -v -e '^REQUIRE_BLOBS=' -e '^BLOBS_' "$dm/backup.env" | sed 's/^RETENTION_DAYS=.*/RETENTION_DAYS=7/' > "$tmp/backup.env.old"
printf 'BLOBS_SYNC_IMAGE=amazon/aws-cli@sha256:operator\nBLOBS_BUCKET=moj-bucket' >> "$tmp/backup.env.old"
cp "$tmp/backup.env.old" "$dm/backup.env"
install_inst "$root" firma-m 3105 OFFSITE_REMOTE=s3acos:b/acos >"$tmp/o-mig" 2>&1 || bad "install na istniejacym backup.env: $(cat "$tmp/o-mig")"
grep -qx 'REQUIRE_BLOBS=1' "$dm/backup.env" || bad 'migracja: brak REQUIRE_BLOBS'
grep -qx 'BLOBS_DOCKER_NETWORK=acos-firma-m_storage' "$dm/backup.env" || bad 'migracja: brak BLOBS_DOCKER_NETWORK'
grep -qx 'BLOBS_BUCKET=moj-bucket' "$dm/backup.env" || bad 'migracja nadpisala BLOBS_BUCKET operatora'
[ "$(grep -c '^BLOBS_BUCKET=' "$dm/backup.env")" = 1 ] || bad 'migracja zdublowala BLOBS_BUCKET'
grep -qx 'RETENTION_DAYS=7' "$dm/backup.env" || bad 'migracja zmienila wartosc operatora RETENTION_DAYS'
grep -qx 'BLOBS_SYNC_IMAGE=amazon/aws-cli@sha256:operator' "$dm/backup.env" || bad 'migracja zgubila BLOBS_SYNC_IMAGE'
cp "$dm/backup.env" "$tmp/backup.env.after1"
install_inst "$root" firma-m 3105 OFFSITE_REMOTE=s3acos:b/acos >/dev/null 2>&1 || bad 'drugi install po migracji'
cmp -s "$dm/backup.env" "$tmp/backup.env.after1" || bad 'migracja backup.env nie jest idempotentna'
ls "$dm"/kek-export-*.tar.age >/dev/null 2>&1 || bad 'brak paczki eksportu KEK'
# Walidacja wejścia.
install_inst "$root" firma-b 3106 MONITORING=maybe >/dev/null 2>&1 && bad 'zły MONITORING przyjęty'
install_inst "$root" 'Zle Nazwa' 3102 >/dev/null 2>&1 && bad 'zła nazwa przyjęta'
install_inst "$root" firma-b 80 >/dev/null 2>&1 && bad 'port 80 przyjęty'
install_inst "$root" firma-b 3102 NIGHT_MODE=maybe >/dev/null 2>&1 && bad 'zły NIGHT_MODE przyjęty'

# Cisza nocna: domyślnie off (20:30 lokalnie nie blokuje), on blokuje kodem 75, TZ procesu = UTC.
night=$(TZ=UTC date -d '2026-12-01 19:30:00' +%s) # 20:30 w Warszawie
NIGHT_GUARD_NOW_EPOCH="$night" TZ=UTC install_inst "$root" firma-c 3103 >/dev/null 2>&1 || bad 'NIGHT_MODE=off nie powinien blokować'
NIGHT_GUARD_NOW_EPOCH="$night" TZ=UTC install_inst "$root" firma-d 3104 NIGHT_MODE=on >/dev/null 2>&1
[ $? -eq 75 ] || bad 'NIGHT_MODE=on o 20:30 powinien dać kod 75'
[ -d "$root/firma-d" ] && bad 'przy ciszy nocnej nie wolno tworzyć instancji'

# Brak sekretów w repo: instalator i przykład nie zawierają wartości (gitleaks na CI, tu przegląd wzorca).
grep -nE '(password|token)=[A-Za-z0-9]{16,}' "$INSTALL_DIR/instance.env.example" && bad 'sekret w instance.env.example'

[ "$fail" -eq 0 ] && echo 'install.e2e: OK'
exit "$fail"
