#!/usr/bin/env bash
# Instalator instancji ACOS (M6-T08). Idempotentny, single-tenant, Docker Compose.
# Kroki: wymagania -> sekrety (poza repo) -> Compose -> migracje -> streamy NATS -> Brand Kit.
# Brak endpointu provisioningu. Konfiguracja wylacznie przez zmienne srodowiska (instance.env.example).
# Swieza instalacja dziala na loginie runtime acos_app (app_rw); migracje i provisioning rol robi admin (profil admin).
# Opcje: MONITORING=on (Prometheus), INSTALL_TIMERS=auto|on|off (timery backupu/restore-drill), KEK_RECIPIENTS (eksport KEK),
# ADMIN_LOGIN (pierwszy administrator), OFFSITE_REMOTE (rclone). Opis: docs/operator/zmienne-srodowiskowe.md.
# Kody: 0 OK, 2 blad konfiguracji/wymagan, 75 cisza nocna (tylko NIGHT_MODE=on).
set -euo pipefail
ROOT="${REPO_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
DOCKER="${DOCKER:-docker}"
START_TS=$(date +%s)
die() { echo "install: $*" >&2; exit 2; }

INSTANCE_NAME="${INSTANCE_NAME:-}"
APP_PORT="${APP_PORT:-}"
INSTANCE_ROOT="${INSTANCE_ROOT:-/srv/acos}"
NIGHT_MODE="${NIGHT_MODE:-off}"
NIGHT_START="${NIGHT_START:-1900}"
NIGHT_END="${NIGHT_END:-0655}"
TZ_INSTANCE="${TZ:-Europe/Warsaw}"
MONITORING="${MONITORING:-off}"
INSTALL_TIMERS="${INSTALL_TIMERS:-auto}"
SYSTEMD_DIR="${SYSTEMD_DIR:-/etc/systemd/system}"
SYSTEMCTL="${SYSTEMCTL:-systemctl}"
APP_DB_USER="${ACOS_DB_APP_USER:-acos_app}"

[[ "$INSTANCE_NAME" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || die "INSTANCE_NAME niepoprawna (^[a-z][a-z0-9-]{1,30}$)"
{ [[ "$APP_PORT" =~ ^[0-9]{4,5}$ ]] && [ "$APP_PORT" -ge 1024 ] && [ "$APP_PORT" -le 65535 ]; } || die "APP_PORT niepoprawny (1024-65535)"
case "$NIGHT_MODE" in on|off) ;; *) die "NIGHT_MODE musi byc on lub off" ;; esac
case "$MONITORING" in on|off) ;; *) die "MONITORING musi byc on lub off" ;; esac
case "$INSTALL_TIMERS" in auto|on|off) ;; *) die "INSTALL_TIMERS musi byc auto, on lub off" ;; esac
[[ "$APP_DB_USER" =~ ^[a-z_][a-z0-9_]{0,54}$ ]] || die "ACOS_DB_APP_USER niepoprawna (max 55 znakow, dochodzi sufiks _worker)"
[ "$APP_PORT" -le 63535 ] || die "APP_PORT musi byc <= 63535 (port Postgresa na loopbacku to APP_PORT+2000)"
PG_HOST_PORT=$((APP_PORT + 2000))
[[ "$NIGHT_START$NIGHT_END" =~ ^[0-9]{8}$ ]] || die "NIGHT_START/NIGHT_END musza byc w formacie HHMM"

# Cisza nocna: domyslnie wylaczona u klientow; przy on guard z wymuszonym TZ=Europe/Warsaw.
if [ "$NIGHT_MODE" = on ]; then
  NIGHT_START="$NIGHT_START" NIGHT_END="$NIGHT_END" TZ=Europe/Warsaw bash "$ROOT/infra/ops/night-guard.sh" || exit $?
fi

# Wymagania hosta.
missing=()
for c in "$DOCKER" age-keygen jq openssl; do command -v "$c" >/dev/null 2>&1 || missing+=("$c"); done
[ "${#missing[@]}" -eq 0 ] || die "brak wymaganych narzedzi: ${missing[*]}"
"$DOCKER" compose version >/dev/null 2>&1 || die "brak pluginu docker compose"
# env_file z `required: false` (docker-compose.yml) wymaga Docker Compose >= 2.24; starszy parser odrzuci plik albo zignoruje app.env.
compose_ver="$("$DOCKER" compose version --short 2>/dev/null | head -n1 | tr -d 'v[:space:]')"
if [[ "$compose_ver" =~ ^([0-9]+)\.([0-9]+) ]]; then
  if [ "${BASH_REMATCH[1]}" -lt 2 ] || { [ "${BASH_REMATCH[1]}" -eq 2 ] && [ "${BASH_REMATCH[2]}" -lt 24 ]; }; then
    die "wymagany Docker Compose >= 2.24 (env_file required:false), wykryto $compose_ver; zaktualizuj plugin docker compose"
  fi
else
  die "nie udalo sie ustalic wersji Docker Compose (docker compose version --short); wymagany >= 2.24"
fi

DIR="$INSTANCE_ROOT/$INSTANCE_NAME"
SECRETS="$DIR/secrets"
ENVF="$DIR/compose.env"
PROJECT="acos-$INSTANCE_NAME"

# Izolacja: zadna inna instancja nie moze uzywac tego portu.
for other in "$INSTANCE_ROOT"/*/compose.env; do
  [ -f "$other" ] || continue
  [ "$(dirname "$other")" = "$DIR" ] && continue
  if grep -qx "APP_PORT=$APP_PORT" "$other"; then die "port $APP_PORT zajety przez instancje $(basename "$(dirname "$other")")"; fi
done

umask 077
mkdir -p "$SECRETS" "$DIR/backups"
chmod 700 "$SECRETS"

# P2-2: token serwisowy nie jest czytelny dla wszystkich. Kontenery dzialaja jako uid 1000: przy instalacji z roota oddajemy plik temu
# uzytkownikowi (chmod 400), inaczej (brak chown) zostaje 644 chroniony katalogiem secrets (700).
protect_token() {
  if [ "$(id -u)" = 0 ] && chown 1000:1000 "$SECRETS/agent_service_token" 2>/dev/null; then
    chmod 400 "$SECRETS/agent_service_token"
  else
    chmod 644 "$SECRETS/agent_service_token"
  fi
}
gen() { # gen <plik> <bajty>: tworzy sekret tylko gdy go nie ma (idempotencja)
  [ -s "$SECRETS/$1" ] || openssl rand -hex "$2" > "$SECRETS/$1"
}
gen_alpha() { # jak gen, ale z prefiksem literowym: parser nats.conf myli hex zaczynający się cyfrą z liczbą
  [ -s "$SECRETS/$1" ] || printf 'k%s' "$(openssl rand -hex "$2")" > "$SECRETS/$1"
}
gen postgres_password 24
gen_alpha nats_core_password 24
gen_alpha nats_worker_password 24
gen agent_service_token 32
gen minio_root_user 8
gen minio_root_password 24
gen phone_lookup_key 32
gen metrics_token 32
# P2-3: klucz HMAC dla refHash (meta audytu), 32 bajty; tylko core. Utrata klucza = utrata korelacji skrotow, wiec jest w kopii kluczy.
gen acos_audit_hmac_key 32
gen acos_app_password 24
# P1-A: osobny sekret loginu workera (rola app_worker); nigdy nie wspoldzielony z acos_app_password.
gen acos_worker_password 24
[ -s "$SECRETS/age.key" ] || age-keygen -o "$SECRETS/age.key" >/dev/null 2>&1
age-keygen -y "$SECRETS/age.key" > "$SECRETS/age.pub"
# Zadanie 4: osobne tozsamosci kopii (keys/db/blobs) + podpis manifestu; age.key zostaje dla sekretow runtime i starszych kopii.
bash "$(cd "$(dirname "$0")/.." && pwd)/ops/age-rotate.sh" "$SECRETS" >/dev/null
# Kontenery dzialaja jako uzytkownik node (uid 1000): pliki sekretow musza byc czytelne w kontenerze. Ochrone daje katalog $SECRETS (chmod 700, wlasciciel root).
chmod 644 "$SECRETS"/* 2>/dev/null || true
grep -Eq '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' "$SECRETS/agent_service_token" && protect_token
[ -s "$DIR/agent_id" ] || cat /proc/sys/kernel/random/uuid > "$DIR/agent_id"

# compose.env: sekcja zarzadzana przez instalator (miedzy znacznikami, odtwarzana przy kazdym uruchomieniu) oraz wartosci operatora
# poza nia (zachowywane). Starsze pliki bez znacznikow: zachowujemy wszystkie wiersze o kluczach spoza sekcji zarzadzanej.
MANAGED_BEGIN="# >>> ACOS-MANAGED (install.sh odtwarza ten blok; wlasne wpisy dodawaj PONIZEJ znacznika END) >>>"
MANAGED_END="# <<< ACOS-MANAGED <<<"
MANAGED_TMP="$(mktemp)"
trap 'rm -f "$MANAGED_TMP" "${OPERATOR_TMP:-}"' EXIT
cat > "$MANAGED_TMP" <<ENV
INSTANCE_NAME=$PROJECT
TZ=$TZ_INSTANCE
APP_PORT=$APP_PORT
POSTGRES_USER=acos
POSTGRES_DB=acos
POSTGRES_PASSWORD_FILE=$SECRETS/postgres_password
NATS_CORE_PASSWORD_FILE=$SECRETS/nats_core_password
NATS_WORKER_PASSWORD_FILE=$SECRETS/nats_worker_password
AGENT_SERVICE_TOKEN_FILE=$SECRETS/agent_service_token
AGE_KEY_FILE=$SECRETS/age.key
SECRETS_AGE_RECIPIENT=$(cat "$SECRETS/age.pub")
ACOS_PHONE_LOOKUP_KEY=$(cat "$SECRETS/phone_lookup_key")
ACOS_METRICS_TOKEN=$(cat "$SECRETS/metrics_token")
ACOS_METRICS_TOKEN_FILE=$SECRETS/metrics_token
ACOS_AUDIT_HMAC_KEY_FILE=$SECRETS/acos_audit_hmac_key
ACOS_DB_APP_USER=$APP_DB_USER
ACOS_DB_WORKER_USER=${APP_DB_USER}_worker
ACOS_DB_APP_PASSWORD_FILE=$SECRETS/acos_app_password
ACOS_DB_WORKER_PASSWORD_FILE=$SECRETS/acos_worker_password
POSTGRES_HOST_PORT=$PG_HOST_PORT
AGENT_ID=$(cat "$DIR/agent_id")
MINIO_ROOT_USER_FILE=$SECRETS/minio_root_user
MINIO_ROOT_PASSWORD_FILE=$SECRETS/minio_root_password
NIGHT_MODE=$NIGHT_MODE
NIGHT_START=$NIGHT_START
NIGHT_END=$NIGHT_END
ENV

# Konfiguracja aplikacji (LLM, SMTP, MinIO, SSRF, compliance) z app.env instancji; szablon kopiowany raz, edycje operatora zostaja.
APPENV="$DIR/app.env"
[ -f "$APPENV" ] || { cp "$ROOT/infra/compose/app.env.example" "$APPENV"; chmod 600 "$APPENV"; }
echo "ACOS_APP_ENV_FILE=$APPENV" >> "$MANAGED_TMP"

# Fake LLM fail-closed: bez realnego dostawcy instalacja produkcyjna startuje tylko z jawna zgoda operatora (ACOS_LLM_ALLOW_FAKE=1
# w app.env albo w srodowisku instalatora, ktore zapisujemy do app.env). Wartosci domyslne repo (app-defaults.env) tej zgody nie dają.
app_env_get() { grep -E "^$1=" "$APPENV" | tail -n1 | cut -d= -f2- || true; }
if [ "${ACOS_LLM_ALLOW_FAKE:-}" = 1 ] && [ "$(app_env_get ACOS_LLM_ALLOW_FAKE)" != 1 ]; then
  echo "ACOS_LLM_ALLOW_FAKE=1" >> "$APPENV"
  echo "install: UWAGA, jawna zgoda operatora na fake LLM zapisana w $APPENV (wyniki zadan agentow to tekst testowy, nie dla klientow)" >&2
fi
llm_provider="$(app_env_get ACOS_LLM_PROVIDER)"; llm_provider="${llm_provider:-fake}"
if [ "$llm_provider" = fake ] && [ "$(app_env_get ACOS_LLM_ALLOW_FAKE)" != 1 ]; then
  die "brak realnego dostawcy LLM: ustaw w $APPENV ACOS_LLM_PROVIDER=anthropic|openai-compatible (z kluczem i modelem), albo wprost ACOS_LLM_ALLOW_FAKE=1 (tylko staging/demo; agent-worker odmawia startu bez tej zgody). Uruchom install ponownie."
fi

# P1-D: worker w produkcji przy ACOS_LLM_ROUTE=auto idzie WYLACZNIE przez brame core, a ta wlacza sie dopiero od LLM_ANTHROPIC_API_KEY
# i LLM_ANTHROPIC_MODEL. Dla anthropic mapujemy ACOS_LLM_API_KEY/ACOS_LLM_MODEL na zmienne core, gdy te nie sa ustawione.
# openai-compatible core nie obsluguje: tylko jawny ACOS_LLM_ROUTE=direct (bez llm_calls i budzetu w Postgresie).
llm_route="$(app_env_get ACOS_LLM_ROUTE)"; llm_route="${llm_route:-auto}"
if [ "$llm_provider" = anthropic ]; then
  if [ -z "$(app_env_get LLM_ANTHROPIC_API_KEY)" ] && [ -n "$(app_env_get ACOS_LLM_API_KEY)" ]; then
    echo "LLM_ANTHROPIC_API_KEY=$(app_env_get ACOS_LLM_API_KEY)" >> "$APPENV"
    echo "install: zmapowano ACOS_LLM_API_KEY na LLM_ANTHROPIC_API_KEY (brama LLM w core)" >&2
  fi
  if [ -z "$(app_env_get LLM_ANTHROPIC_MODEL)" ] && [ -n "$(app_env_get ACOS_LLM_MODEL)" ]; then
    echo "LLM_ANTHROPIC_MODEL=$(app_env_get ACOS_LLM_MODEL)" >> "$APPENV"
    echo "install: zmapowano ACOS_LLM_MODEL na LLM_ANTHROPIC_MODEL (brama LLM w core)" >&2
  fi
  if [ "$llm_route" != direct ] && { [ -z "$(app_env_get LLM_ANTHROPIC_API_KEY)" ] || [ -z "$(app_env_get LLM_ANTHROPIC_MODEL)" ]; }; then
    die "ACOS_LLM_PROVIDER=anthropic wymaga w $APPENV zmiennych LLM_ANTHROPIC_API_KEY i LLM_ANTHROPIC_MODEL (albo ACOS_LLM_API_KEY i ACOS_LLM_MODEL, zmapujemy je); bez nich kazde wywolanie LLM konczy sie 404. Uruchom install ponownie."
  fi
elif [ "$llm_provider" = openai-compatible ] && [ "$llm_route" != direct ]; then
  die "ACOS_LLM_PROVIDER=openai-compatible nie ma dostawcy w core (wywolania LLM dawalyby 404). Ustaw jawnie ACOS_LLM_ROUTE=direct w $APPENV (bez zapisu llm_calls, budzet tylko w pamieci workera) albo uzyj anthropic."
fi
[ "$llm_route" != direct ] || echo "install: UWAGA, ACOS_LLM_ROUTE=direct: worker wola dostawce LLM bezposrednio (bez llm_calls i budzetu w Postgresie)" >&2

# P1-A: waski env_file workera (worker.env): tylko ACOS_LLM_*, cennik i ustawienia nie-sekretne. Bez MINIO_*, LLM_ANTHROPIC_*, webhookow, SMTP.
# Klucz ACOS_LLM_API_KEY(_FILE) tylko przy ACOS_LLM_ROUTE=direct (inaczej worker idzie przez core i klucza nie uzywa).
WORKERENV="$DIR/worker.env"
{
  echo "# Generowane przez install.sh z app.env (nie edytuj): waski zestaw zmiennych agent-workera."
  grep -E '^(ACOS_LLM_|LLM_PRICING_JSON=|LLM_USD_PLN_RATE=|ACOS_ALLOW_|LOG_LEVEL=)' "$APPENV" || true
} | { if [ "$llm_route" = direct ]; then cat; else grep -Ev '^ACOS_LLM_API_KEY(_FILE)?='; fi; } > "$WORKERENV.new"
chmod 600 "$WORKERENV.new"
mv -f "$WORKERENV.new" "$WORKERENV"
echo "ACOS_WORKER_ENV_FILE=$WORKERENV" >> "$MANAGED_TMP"

# Bloby dokumentow: core w produkcji odmawia startu bez MinIO (metadane w Postgresie, bloby nie moga byc w pamieci procesu).
# Bez wlasnego MINIO_ENDPOINT operatora instalator wpisuje do app.env wbudowany MinIO (profil docs) z kluczem root z sekretow.
USE_BUILTIN_MINIO=0
minio_endpoint="$(app_env_get MINIO_ENDPOINT)"
if [ -z "$minio_endpoint" ]; then
  {
    echo "MINIO_ENDPOINT=minio:9000"
    echo "MINIO_USE_SSL=false"
    echo "MINIO_BUCKET=acos-docs"
    echo "MINIO_ACCESS_KEY=$(cat "$SECRETS/minio_root_user")"
    echo "MINIO_SECRET_KEY=$(cat "$SECRETS/minio_root_password")"
  } >> "$APPENV"
  USE_BUILTIN_MINIO=1
elif [[ "$minio_endpoint" == minio:* ]]; then
  USE_BUILTIN_MINIO=1
fi

# Profile Compose instancji (dla update.sh): core, docs (wbudowany magazyn), monitoring.
ACTIVE_PROFILES="core"
[ "$USE_BUILTIN_MINIO" = 1 ] && ACTIVE_PROFILES="$ACTIVE_PROFILES,docs"
[ "$MONITORING" = on ] && ACTIVE_PROFILES="$ACTIVE_PROFILES,monitoring"
echo "ACOS_COMPOSE_PROFILES=$ACTIVE_PROFILES" >> "$MANAGED_TMP"

# Zlozenie compose.env: wartosci operatora (poza blokiem zarzadzanym, bez kluczy zarzadzanych) + swiezy blok zarzadzany.
OPERATOR_TMP="$(mktemp)"
if [ -f "$ENVF" ]; then
  managed_keys="$(grep -E '^[A-Z][A-Z0-9_]*=' "$MANAGED_TMP" | cut -d= -f1 | sort -u)"
  awk -v b="$MANAGED_BEGIN" -v e="$MANAGED_END" -v keys="$managed_keys" '
    BEGIN { n = split(keys, k, "\n"); for (i = 1; i <= n; i++) mk[k[i]] = 1 }
    $0 == b { skip = 1; next }
    $0 == e { skip = 0; next }
    skip { next }
    { split($0, kv, "="); if (kv[1] in mk) next; print }
  ' "$ENVF" > "$OPERATOR_TMP"
fi
{ echo "$MANAGED_BEGIN"; cat "$MANAGED_TMP"; echo "$MANAGED_END"; cat "$OPERATOR_TMP"; } > "$ENVF.new"
chmod 600 "$ENVF.new"
mv -f "$ENVF.new" "$ENVF"

PROFILES=(--profile core)
[ "$USE_BUILTIN_MINIO" = 1 ] && PROFILES+=(--profile docs)
[ "$MONITORING" = on ] && PROFILES+=(--profile monitoring)
DC=("$DOCKER" compose -p "$PROJECT" -f "$ROOT/infra/compose/docker-compose.yml" --env-file "$ENVF" "${PROFILES[@]}")
DCA=("$DOCKER" compose -p "$PROJECT" -f "$ROOT/infra/compose/docker-compose.yml" --env-file "$ENVF" --profile core --profile admin)

# Kolejnosc wazna: core loguje sie jako acos_app, wiec rola musi istniec zanim core wystartuje,
# a core przy starcie zaklada konsumenta INTENT, wiec strumienie NATS musza istniec przed jego startem.
"${DC[@]}" up -d --build --wait --wait-timeout 180 postgres nats
# Migracje i provisioning rol kontem admina (kontener migrate), nie runtime core.
# --build: przy aktualizacji obraz migrate musi powstac z biezacego kodu (inaczej stare migracje, a core z nowym kodem oczekuje nowego schematu).
"${DCA[@]}" run --rm --build -T migrate
echo "install: migracje zastosowane"
"${DCA[@]}" run --rm --build -T migrate provision-app-role
echo "install: login $APP_DB_USER (app_rw) zapewniony"
# Agent serwisowy (AGENT_ID) w bazie: konto admina (app_rw nie ma INSERT na ai_systems). Idempotentne; bez rekordu worker halt "agent nieznany".
"${DCA[@]}" run --rm -T -e "AGENT_ID=$(cat "$DIR/agent_id")" migrate register-service-agent
echo "install: agent serwisowy $(cat "$DIR/agent_id") zarejestrowany"
# Strumienie NATS przez kontener nats-box w sieci projektu: bez CLI nats na hoscie i bez wystawiania portu NATS.
DOCKER="$DOCKER" NATS_BOX_NETWORK="${PROJECT}_internal" NATS_URL="nats://nats:4222" NATS_USER=core NATS_PASSWORD_FILE="$SECRETS/nats_core_password" "$ROOT/infra/nats/apply-streams.sh"
echo "install: strumienie NATS zastosowane"
"${DC[@]}" up -d --build --wait --wait-timeout 180

# Token serwisowy workera: JWT podpisany kluczem api-token-hmac-key (tworzony przez core przy starcie), wydany przez CLI core z wpisem w audycie.
# agent_service_token z gen() to tylko wypelniacz (core go nie przyjmie). Istniejacy JWT zostaje; rotacja: REISSUE_SERVICE_TOKEN=1.
# P2-3: samo dopasowanie formatu JWT nie dowodzi, ze podpis jest wazny (po utracie api-token-hmac-key stary token pasuje do regexu,
# a worker dostaje 401). Weryfikujemy token u core: 401 na trasie z uwierzytelnieniem = token niewazny, wydajemy nowy.
token_rejected() {
  local code
  code="$(SVC_TOKEN_CHECK="$(cat "$SECRETS/agent_service_token")" "${DC[@]}" exec -T -e SVC_TOKEN_CHECK core node -e \
    "fetch('http://127.0.0.1:3000/api/v1/llm/complete',{method:'POST',headers:{authorization:'Bearer '+process.env.SVC_TOKEN_CHECK,'content-type':'application/json'},body:'{}'}).then(r=>console.log(r.status)).catch(()=>console.log(0))" 2>/dev/null | tail -n1 | tr -d '[:space:]')" || true
  [ "$code" = 401 ]
}
if [ "${REISSUE_SERVICE_TOKEN:-0}" = 1 ] || ! grep -Eq '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' "$SECRETS/agent_service_token" || token_rejected; then
  svc_token="$("${DC[@]}" exec -T -e "AGENT_ID=$(cat "$DIR/agent_id")" core node dist/bootstrap/service-token-cli.js | tail -n1 | tr -d '[:space:]')"
  [[ "$svc_token" =~ ^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$ ]] || die "nie udalo sie wydac tokenu serwisowego (service-token-cli)"
  printf '%s\n' "$svc_token" > "$SECRETS/agent_service_token"
  protect_token
  unset svc_token
  # Worker czyta token przy starcie: restart po podmianie wypelniacza na prawdziwy JWT.
  "${DC[@]}" restart agent-worker
  echo "install: token serwisowy agent-worker wydany i zapisany w sekrecie agent_service_token"
fi

# Pierwszy administrator (idempotentne): tylko gdy podano ADMIN_LOGIN; haslo jednorazowe na stdout.
if [ -n "${ADMIN_LOGIN:-}" ]; then
  BOOT_ENV=(-e "ACOS_BOOTSTRAP_ADMIN_LOGIN=$ADMIN_LOGIN")
  "${DC[@]}" exec -T "${BOOT_ENV[@]}" core node dist/bootstrap/admin-cli.js
fi

if [ -n "${BLUEPRINT_FILE:-}" ] && [ -n "${BRAND_LOAD_CMD:-}" ]; then
  [ -f "$BLUEPRINT_FILE" ] || die "BLUEPRINT_FILE nie istnieje"
  # shellcheck disable=SC2086
  BLUEPRINT_FILE="$BLUEPRINT_FILE" "${DC[@]}" exec -T core $BRAND_LOAD_CMD
  echo "install: Brand Kit zaladowany"
else
  echo "install: Brand Kit pominiety (brak BLUEPRINT_FILE/BRAND_LOAD_CMD)"
fi

# Kopia zapasowa: env hosta, timery systemd, opcjonalny eksport KEK (infra/ops, docs/runbooks/backup-restore.md).
KEYS_DIR="$DIR/kek"
BENV="$DIR/backup.env"
mkdir -p "$KEYS_DIR" "$DIR/backups"
chmod 700 "$KEYS_DIR"
# KEK (plik SecretStore) mieszka w wolumenie core-secrets; kopia na host jest potrzebna dla backup.sh. Odswiez po rotacji KEK.
if "${DC[@]}" cp core:/var/lib/acos/secrets.json "$KEYS_DIR/secrets.json" >/dev/null 2>&1; then
  chmod 600 "$KEYS_DIR/secrets.json"
else
  echo "install: UWAGA, nie skopiowano secrets.json z core (backup.sh odmowi pracy bez KEYS_FILE); powtorz install po starcie core" >&2
fi
if [ ! -f "$SECRETS/pgpass" ]; then
  printf '127.0.0.1:%s:acos:acos:%s\n' "$PG_HOST_PORT" "$(cat "$SECRETS/postgres_password")" > "$SECRETS/pgpass"
  chmod 600 "$SECRETS/pgpass"
fi
# P1-C/P1-E: konfiguracja kopii blobow przez jednorazowy kontener aws-cli w sieci storage projektu (bez mc i bez portow magazynu na hoscie).
# BLOBS_SYNC_IMAGE: domyslnie tag amazon/aws-cli:2.17.0 (w backup.sh). Dla powtarzalnosci operator przypina digest w backup.env
# (np. BLOBS_SYNC_IMAGE=amazon/aws-cli@sha256:<digest z `docker buildx imagetools inspect amazon/aws-cli:2.17.0`>), albo wskazuje lustro rejestru.
blobs_cfg_lines() {
  echo "REQUIRE_BLOBS=1"
  echo "BLOBS_DOCKER_NETWORK=${PROJECT}_storage"
  echo "BLOBS_S3_ENDPOINT=http://minio:9000"
  echo "BLOBS_BUCKET=$(app_env_get MINIO_BUCKET | grep . || echo acos-docs)"
  echo "BLOBS_ACCESS_KEY_FILE=$SECRETS/minio_root_user"
  echo "BLOBS_SECRET_KEY_FILE=$SECRETS/minio_root_password"
}
if [ ! -f "$BENV" ]; then
  {
    echo "# Konfiguracja kopii instancji $PROJECT (chmod 600, poza repo). Edytuj recznie; install.sh nie nadpisuje."
    echo "DATABASE_URL=postgres://acos@127.0.0.1:$PG_HOST_PORT/acos"
    echo "PGPASSFILE=$SECRETS/pgpass"
    echo "BACKUP_DIR=$DIR/backups"
    echo "KEYS_FILE=$KEYS_DIR/secrets.json"
    echo "AUDIT_HMAC_KEY_FILE=$SECRETS/acos_audit_hmac_key"
    echo "AGE_RECIPIENT=$(cat "$SECRETS/age.pub")"
    echo "RETENTION_DAYS=30"
    echo "OFFSITE_REMOTE=${OFFSITE_REMOTE:-}"
    echo "OFFSITE_RETENTION_DAYS=90"
    [ -n "${OFFSITE_REMOTE:-}" ] || echo "ACOS_ALLOW_NO_OFFSITE=1"
    if [ "$USE_BUILTIN_MINIO" = 1 ]; then blobs_cfg_lines; fi
    echo "NODE_TEXTFILE_DIR=${NODE_TEXTFILE_DIR:-/var/lib/node_exporter/textfile}"
    echo "BACKUP_METRICS_FILE=${NODE_TEXTFILE_DIR:-/var/lib/node_exporter/textfile}/acos_backup.prom"
    echo "DRILL_METRICS_FILE=${NODE_TEXTFILE_DIR:-/var/lib/node_exporter/textfile}/acos_restore_drill.prom"
    [ -z "${ACOS_DRILL_AGE_IDENTITY:-}" ] || echo "AGE_IDENTITY=$ACOS_DRILL_AGE_IDENTITY"
  } > "$BENV"
  chmod 600 "$BENV"
fi
# P1-E: istniejacy backup.env (instancja sprzed kopii blobow) dostaje brakujace REQUIRE_BLOBS/BLOBS_*; wartosci operatora zostaja bez zmian.
if [ -f "$BENV" ] && [ "$USE_BUILTIN_MINIO" = 1 ]; then
  while IFS= read -r line; do
    key="${line%%=*}"
    if ! grep -qE "^(export +)?${key}=" "$BENV"; then
      [ -n "$(tail -c1 "$BENV")" ] && echo >> "$BENV"
      echo "$line" >> "$BENV"
      echo "install: dopisano $key do $BENV (kopia blobow)"
    fi
  done < <(blobs_cfg_lines)
  chmod 600 "$BENV"
fi
# P2-3: istniejacy backup.env dostaje sciezke klucza HMAC audytu (kopiowana do archiwum kluczy).
if [ -f "$BENV" ] && ! grep -q '^AUDIT_HMAC_KEY_FILE=' "$BENV"; then
  [ -n "$(tail -c1 "$BENV")" ] && echo >> "$BENV"
  echo "AUDIT_HMAC_KEY_FILE=$SECRETS/acos_audit_hmac_key" >> "$BENV"
  chmod 600 "$BENV"
  echo "install: dopisano AUDIT_HMAC_KEY_FILE do $BENV"
fi
[ -n "${OFFSITE_REMOTE:-}" ] || echo "install: UWAGA, brak OFFSITE_REMOTE: kopie tylko lokalne (ACOS_ALLOW_NO_OFFSITE=1 w $BENV); ustaw off-site" >&2

install_timers() {
  local want="$INSTALL_TIMERS" u src
  [ "$want" = off ] && { echo "install: timery backupu pominiete (INSTALL_TIMERS=off)"; return 0; }
  if [ "$want" = auto ] && { ! command -v "$SYSTEMCTL" >/dev/null 2>&1 || [ ! -w "$SYSTEMD_DIR" ]; }; then
    echo "install: timery backupu pominiete (brak systemd lub uprawnien do $SYSTEMD_DIR; INSTALL_TIMERS=on wymusza)"
    return 0
  fi
  mkdir -p "$SYSTEMD_DIR" || die "nie mozna utworzyc $SYSTEMD_DIR"
  for u in acos-backup.service acos-backup.timer acos-restore-drill.service acos-restore-drill.timer; do
    src="$ROOT/infra/ops/systemd/$u"
    [ -f "$src" ] || die "brak szablonu $src"
    sed -e "s#/opt/ai-company-os#$ROOT#g" \
        -e "s#/etc/acos/backup.env#$BENV#g" \
        -e "s#acos-backup.service#acos-backup-$INSTANCE_NAME.service#g" \
        -e "s#acos-restore-drill.service#acos-restore-drill-$INSTANCE_NAME.service#g" \
        -e "s#^Description=ACOS #Description=ACOS $INSTANCE_NAME #" \
        "$src" > "$SYSTEMD_DIR/${u%.*}-$INSTANCE_NAME.${u##*.}"
  done
  "$SYSTEMCTL" daemon-reload
  "$SYSTEMCTL" enable --now "acos-backup-$INSTANCE_NAME.timer"
  if grep -q '^AGE_IDENTITY=' "$BENV"; then
    "$SYSTEMCTL" enable --now "acos-restore-drill-$INSTANCE_NAME.timer"
  else
    echo "install: timer restore-drill zainstalowany, ale NIE wlaczony (brak AGE_IDENTITY; ustaw ACOS_DRILL_AGE_IDENTITY lub wpisz w $BENV, potem systemctl enable --now acos-restore-drill-$INSTANCE_NAME.timer)"
  fi
  echo "install: timery backupu zainstalowane (acos-backup-$INSTANCE_NAME, acos-restore-drill-$INSTANCE_NAME)"
}
install_timers

if [ -n "${KEK_RECIPIENTS:-}" ]; then
  kek_out="$DIR/kek-export-$(TZ=Europe/Warsaw date +%F).tar.age"
  if [ -e "$kek_out" ]; then
    echo "install: eksport KEK juz istnieje ($kek_out)"
  elif [ -s "$KEYS_DIR/secrets.json" ]; then
    KEK_RECIPIENTS="$KEK_RECIPIENTS" KEYS_FILE="$KEYS_DIR/secrets.json" AGE_KEY_FILE="$SECRETS/age.key" AUDIT_HMAC_KEY_FILE="$SECRETS/acos_audit_hmac_key" \
      "$ROOT/infra/ops/kek-export.sh" "$kek_out" || die "eksport KEK nie powiodl sie"
    echo "install: eksport KEK zapisany w $kek_out (przenies poza host do powiernikow)"
  else
    die "KEK_RECIPIENTS ustawione, ale brak $KEYS_DIR/secrets.json (core jeszcze nie utworzyl SecretStore)"
  fi
fi

elapsed=$(( $(date +%s) - START_TS ))
printf '%s\t%s\t%s\n' "$(TZ=Europe/Warsaw date +%Y-%m-%dT%H:%M)" "$PROJECT" "$elapsed" > "$DIR/.installed"
echo "install: OK ($PROJECT, port $APP_PORT, ${elapsed}s)"
