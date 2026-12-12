#!/usr/bin/env bash
# Smoke P0 po instalacji (staging/prod): kontener core zdrowy, healthz, /metrics z tokenem, rola aplikacji bez superusera
# i faktycznie uzywana przez core, katalog WORM zapisywalny, strumien DLQ istnieje, bank-exec wylaczony.
# Wszystkie sprawdzenia przechodza przez `docker exec` (zadnego portu NATS ani Postgresa na hoscie, zadnego DATABASE_URL).
# Kontenery sa wykrywane po etykietach docker compose projektu `acos-<instancja>` (tak nazywa je infra/install/install.sh).
# Tylko odczyty (poza plikiem probnym w WORM, usuwanym od razu). Kod wyjscia: 0 = OK, 1 = co najmniej jedna porazka.
set -uo pipefail
export TZ=Europe/Warsaw

DOCKER="${ACOS_DOCKER:-docker}"
INSTANCE="${ACOS_INSTANCE:-}"
PROJECT="${ACOS_COMPOSE_PROJECT:-${INSTANCE:+acos-$INSTANCE}}"

failures=0
pass() { echo "OK:   $*"; }
fail() {
  echo "FAIL: $*" >&2
  failures=$((failures + 1))
}

# Kontener uslugi compose: $1 = nazwa uslugi. Pusty wynik = brak (lub niejednoznaczne bez ACOS_INSTANCE).
find_container() {
  local svc="$1" args ids
  args=(ps --filter "label=com.docker.compose.service=$svc")
  if [[ -n "$PROJECT" ]]; then
    args+=(--filter "label=com.docker.compose.project=$PROJECT")
  fi
  ids="$("$DOCKER" "${args[@]}" --format '{{.ID}} {{.Label "com.docker.compose.project"}}' 2>/dev/null | awk -v p="$PROJECT" 'p != "" || $2 ~ /^acos-/ { print $1 }')"
  [[ "$(printf '%s\n' "$ids" | grep -c .)" == "1" ]] && printf '%s' "$ids"
}

CORE="${ACOS_CORE_CONTAINER:-$(find_container core || true)}"
PG="${ACOS_PG_CONTAINER:-$(find_container postgres || true)}"
NATS="${ACOS_NATS_CONTAINER:-$(find_container nats || true)}"
DLQ_STREAM="${ACOS_DLQ_STREAM:-DLQ}"

if [[ -z "$CORE" || -z "$PG" || -z "$NATS" ]]; then
  echo "FAIL: nie znaleziono jednoznacznie kontenerow core/postgres/nats (core='$CORE' postgres='$PG' nats='$NATS')." >&2
  echo "      Ustaw ACOS_INSTANCE=<nazwa instancji z install.sh> (projekt compose acos-<nazwa>) albo ACOS_CORE_CONTAINER/ACOS_PG_CONTAINER/ACOS_NATS_CONTAINER." >&2
  exit 1
fi

core_env() { "$DOCKER" exec "$CORE" printenv "$1" 2>/dev/null || true; }

# 0. kontener core ma zdrowy healthcheck
health="$("$DOCKER" inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$CORE" 2>/dev/null || true)"
if [[ "$health" == "healthy" || "$health" == "running" ]]; then
  pass "kontener core: $health"
else
  fail "kontener core niezdrowy (status='$health')"
fi

# 1+2. healthz i /metrics z wnetrza kontenera core (port wewnetrzny, token z jego srodowiska)
PROBE_JS='const p=process.env.PORT||3000,b="http://127.0.0.1:"+p,t=process.env.ACOS_METRICS_TOKEN||"";
(async()=>{const h=await fetch(b+"/healthz");const ok=(await h.text()).includes("\"status\":\"ok\"")?"ok":"bad";
const a=await fetch(b+"/metrics");const c=await fetch(b+"/metrics",{headers:{authorization:"Bearer "+t}});
console.log([h.status,ok,a.status,c.status,t?"token":"notoken"].join(" "))})().catch(()=>console.log("err"))'
probe="$("$DOCKER" exec "$CORE" node -e "$PROBE_JS" 2>/dev/null || echo err)"
read -r h_code h_ok m_anon m_auth m_tok <<<"$probe"
if [[ "$h_code" == "200" && "$h_ok" == "ok" ]]; then
  pass "healthz"
else
  fail "healthz niedostepny lub status != ok (odpowiedz: '$probe')"
fi
if [[ "$m_tok" != "token" ]]; then
  fail "ACOS_METRICS_TOKEN nie ustawiony w kontenerze core (nie mozna sprawdzic /metrics)"
elif [[ "$m_anon" =~ ^(401|403|404)$ && "$m_auth" == "200" ]]; then
  pass "/metrics: bez tokenu $m_anon, z tokenem 200"
else
  fail "/metrics: bez tokenu=$m_anon (oczekiwano 401/403/404), z tokenem=$m_auth (oczekiwano 200)"
fi

# 3. core laczy sie loginem aplikacyjnym (ACOS_DB_APP_USER), ktory nie ma uprawnien administracyjnych
APP_ROLE="${ACOS_PG_APP_ROLE:-$(core_env ACOS_DB_APP_USER)}"
if [[ -z "$APP_ROLE" ]]; then
  fail "core nie ma ACOS_DB_APP_USER: laczy sie jako superuser bazy (provisioning: docs/runbooks/db-roles.md)"
elif ! [[ "$APP_ROLE" =~ ^[a-z_][a-z0-9_]*$ ]]; then
  fail "niepoprawna nazwa roli aplikacji '$APP_ROLE'"
else
  # shellcheck disable=SC2016  # zmienne rozwija shell w kontenerze, nie lokalny
  flags="$(printf "SELECT rolsuper::int || rolbypassrls::int || rolcreaterole::int || rolcreatedb::int FROM pg_roles WHERE rolname = '%s' AND rolcanlogin" "$APP_ROLE" |
    "$DOCKER" exec -i "$PG" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA' 2>/dev/null | tr -d '[:space:]')"
  if [[ -z "$flags" ]]; then
    fail "rola $APP_ROLE nie istnieje, nie ma LOGIN albo brak dostepu do bazy"
  elif [[ "$flags" == "0000" ]]; then
    pass "rola $APP_ROLE (login core) bez superuser/bypassrls/createrole/createdb"
  else
    fail "rola $APP_ROLE ma podwyzszone uprawnienia (super,bypassrls,createrole,createdb = $flags)"
  fi
fi

# 4. katalog WORM zapisywalny dla procesu core
WORM_DIR="${AUDIT_WORM_DIR:-$(core_env AUDIT_WORM_DIR)}"
WORM_DIR="${WORM_DIR:-/var/lib/acos-worm}"
probe_file="$WORM_DIR/.smoke-p0.$$"
if "$DOCKER" exec "$CORE" sh -c "touch '$probe_file' && rm -f '$probe_file'" >/dev/null 2>&1; then
  pass "WORM dir $WORM_DIR zapisywalny"
else
  fail "WORM dir $WORM_DIR niezapisywalny w kontenerze core"
fi

# 5. strumien DLQ istnieje (monitoring NATS z wnetrza kontenera nats, port 8222 nie jest wystawiony na host)
if "$DOCKER" exec "$NATS" wget -qO- "http://127.0.0.1:8222/jsz?accounts=true&streams=true" 2>/dev/null | grep -Eq "\"name\": *\"$DLQ_STREAM\""; then
  pass "strumien $DLQ_STREAM istnieje"
else
  fail "strumien $DLQ_STREAM nie istnieje (infra/nats/apply-streams.sh) lub monitoring NATS niedostepny"
fi

# 6. bank-exec wylaczony (obie nazwy flagi: BANK_EXEC_ENABLED i alias ACOS_BANK_EXEC_ENABLED)
bank_bad=""
for v in BANK_EXEC_ENABLED ACOS_BANK_EXEC_ENABLED; do
  val="$(core_env "$v")"
  if [[ -n "$val" && "$val" != "0" ]]; then bank_bad="$bank_bad $v=$val"; fi
done
if [[ -z "$bank_bad" ]]; then
  pass "bank-exec wylaczony"
else
  fail "bank-exec wlaczony:$bank_bad (musi byc 0 lub puste)"
fi

if [[ "$failures" -gt 0 ]]; then
  echo "SMOKE P0: $failures porazek" >&2
  exit 1
fi
echo "SMOKE P0: OK"
