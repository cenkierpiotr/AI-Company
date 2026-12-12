#!/usr/bin/env bash
# E2E swiezej instalacji BEZ ATRAP (audyt 2026-12-07, B1/B2): prawdziwy docker compose (postgres + nats + core)
# na loginie acos_app (app_rw), prawdziwa audytowana operacja (bootstrap admina -> audit_log/audit_head),
# restart rdzenia i sprawdzenie, ze stan przezyl. Wymaga dockera z pluginem compose, openssl i age-keygen.
# Uruchamiaj w dzien (cisza nocna 19:00-06:55, skrypt sam konczy sie bez testu po 18:50), nice 19, po `uptime`.
# Sprzata po sobie (trap). Zmienne: E2E_PORT (domyslnie losowy 21000-29999), E2E_KEEP=1 (nie sprzataj).
# Opis: docs/runbooks/staging-smoke.md.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  echo 'fresh-install-real: brak dockera z compose, pominieto'
  exit 0
fi
hm=$((10#$(TZ=Europe/Warsaw date +%H%M)))
if [ "$hm" -ge 1850 ] || [ "$hm" -lt 700 ]; then
  echo 'fresh-install-real: cisza nocna serwera testowego, pominieto'
  exit 0
fi
fail=0
bad() { echo "BŁĄD: $*" >&2; fail=1; }

NAME="e2e$(date +%s)$RANDOM"
NAME="${NAME:0:28}"
PORT="${E2E_PORT:-$((21000 + RANDOM % 9000))}"
ROOT="$(mktemp -d)"
PROJECT="acos-$NAME"
ENVF="$ROOT/$NAME/compose.env"
COMPOSE="$REPO/infra/compose/docker-compose.yml"
cleanup() {
  if [ "${E2E_KEEP:-0}" = 1 ]; then
    echo "fresh-install-real: pozostawiono projekt $PROJECT w $ROOT"
    return
  fi
  docker compose -p "$PROJECT" -f "$COMPOSE" --env-file "$ENVF" --profile core --profile admin --profile docs --profile monitoring down -v --remove-orphans >/dev/null 2>&1
  rm -rf "$ROOT"
}
trap cleanup EXIT

dc() { docker compose -p "$PROJECT" -f "$COMPOSE" --env-file "$ENVF" --profile core "$@"; }
psql_q() { dc exec -T postgres sh -c 'psql -tA -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"' _ "$1" 2>/dev/null | tr -d '[:space:]'; }

out="$ROOT/install.out"
if ! INSTANCE_ROOT="$ROOT" INSTANCE_NAME="$NAME" APP_PORT="$PORT" INSTALL_TIMERS=off ADMIN_LOGIN=e2e-admin ACOS_LLM_ALLOW_FAKE=1 \
  nice -n 19 bash "$REPO/infra/install/install.sh" >"$out" 2>&1; then
  echo "BŁĄD: install.sh nie przeszedl: $(sed 's/haslo jednorazowe.*/haslo jednorazowe: [UKRYTE]/' "$out" | tail -20)" >&2
  exit 1
fi
grep -q 'utworzono konto admin' "$out" || bad 'bootstrap admina nie utworzyl konta'

# 1. Przed restartem: konto admina i zapis lancucha audytu (UPDATE audit_head przez app_rw).
acc=$(psql_q "SELECT count(*) FROM user_accounts WHERE login='e2e-admin' AND role='admin'")
seq1=$(psql_q "SELECT seq FROM audit_head WHERE id=1")
[ "$acc" = 1 ] || bad "konto admina nie istnieje (count=$acc)"
{ [ -n "$seq1" ] && [ "$seq1" -ge 1 ]; } 2>/dev/null || bad "audit_head.seq nie wzroslo po audytowanej operacji (seq=$seq1)"
cp1=$(psql_q "SELECT count(*) FROM information_schema.tables WHERE table_name IN ('cp_agents','cp_proposals','cp_idempotency')")
[ "$cp1" = 3 ] || bad "brak tabel stanu control-plane (0550), znaleziono $cp1"
usr=$(psql_q "SELECT count(*) FROM pg_stat_activity WHERE usename='acos_app'")
{ [ -n "$usr" ] && [ "$usr" -ge 1 ]; } 2>/dev/null || bad 'core nie laczy sie jako acos_app'

# 1b. Agent serwisowy workera: aktywny rekord w agents i token JWT (nie wypelniacz) w sekrecie.
ag=$(psql_q "SELECT count(*) FROM agents WHERE id='$(cat "$ROOT/$NAME/agent_id")' AND status='active'")
[ "$ag" = 1 ] || bad "agent serwisowy nie jest zarejestrowany jako active (count=$ag)"
grep -Eq '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' "$ROOT/$NAME/secrets/agent_service_token" || bad 'agent_service_token nie jest JWT'
tok=$(psql_q "SELECT count(*) FROM audit_log WHERE action='auth.service_token_issued'")
[ "$tok" -ge 1 ] 2>/dev/null || bad "brak wpisu audytu auth.service_token_issued (count=$tok)"

# 1c. P0-2: zadanie dla agenta serwisowego wykonuje worker end-to-end (fake LLM): queued -> done przez /internal/task-step (JWT) w core.
AID="$(cat "$ROOT/$NAME/agent_id")"
TASK_ID=$(psql_q "WITH d AS (INSERT INTO process_definitions (name, version, dsl) VALUES ('e2e-worker', 1, '{\"steps\":[]}'::jsonb) RETURNING id), i AS (INSERT INTO process_instances (definition_id, status, correlation_id) SELECT id, 'running', 'e2e-worker' FROM d RETURNING id), t AS (INSERT INTO tasks (instance_id, agent_id, type, payload, taint) SELECT id, '$AID', 'e2e.fake', '{}'::jsonb, 'internal' FROM i RETURNING id) SELECT id FROM t")
[[ "$TASK_ID" =~ ^[0-9a-f-]{36}$ ]] || bad "nie utworzono zadania dla agenta serwisowego (id=$TASK_ID)"
st=queued
for _ in $(seq 1 45); do
  st=$(psql_q "SELECT state FROM tasks WHERE id='$TASK_ID'")
  [ "$st" = done ] || [ "$st" = failed ] && break
  sleep 2
done
[ "$st" = done ] || bad "worker nie wykonal zadania end-to-end (state=$st; payload: $(psql_q "SELECT payload FROM tasks WHERE id='$TASK_ID'"))"
# Jedno wywolanie narzedzia przez /mcp z tokenem serwisowym (JSON-RPC tools/call) + odmowa cudzego zadania (403) i brak tokenu (401).
TOK="$(cat "$ROOT/$NAME/secrets/agent_service_token")"
mcp_call() { curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$PORT/mcp" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' ${2:+-H "authorization: Bearer $2"} \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"record_kpi_metric\",\"arguments\":{\"task_id\":\"$1\",\"metric\":\"tool_calls\",\"value\":1,\"unit\":\"szt\"}}}"; }
[ "$(mcp_call "$TASK_ID" "$TOK")" = 200 ] || bad 'wywolanie narzedzia /mcp z tokenem serwisowym nie zwrocilo 200'
[ "$(mcp_call "$TASK_ID" "")" = 401 ] || bad '/mcp bez tokenu nie zwrocilo 401'
[ "$(mcp_call "00000000-0000-4000-8000-00000000dead" "$TOK")" = 403 ] || bad '/mcp dla cudzego zadania nie zwrocilo 403'
tc=$(psql_q "SELECT count(*) FROM audit_log WHERE action='worker.tool_call'")
[ "$tc" -ge 1 ] 2>/dev/null || bad "brak wpisu audytu worker.tool_call (count=$tc)"
wu=$(psql_q "SELECT count(*) FROM pg_stat_activity WHERE usename LIKE '%_worker'")
{ [ -n "$wu" ] && [ "$wu" -ge 1 ]; } 2>/dev/null || bad 'worker nie laczy sie rola *_worker'

# 2. Restart rdzenia: stan przezyl, lancuch audytu nie cofniety, core zdrowy.
dc restart core >/dev/null 2>&1 || bad 'restart core nie powiodl sie'
dc up -d --wait --wait-timeout 180 core >/dev/null 2>&1 || bad 'core nie wrocil do stanu healthy po restarcie'
acc2=$(psql_q "SELECT count(*) FROM user_accounts WHERE login='e2e-admin' AND role='admin'")
seq2=$(psql_q "SELECT seq FROM audit_head WHERE id=1")
[ "$acc2" = 1 ] || bad "konto admina zniklo po restarcie (count=$acc2)"
{ [ -n "$seq2" ] && [ "$seq2" -ge "${seq1:-0}" ]; } 2>/dev/null || bad "audit_head.seq cofniete po restarcie ($seq1 -> $seq2)"

# 3. Ponowny bootstrap jest idempotentny (nie tworzy drugiego admina).
boot=$(dc exec -T -e ACOS_BOOTSTRAP_ADMIN_LOGIN=e2e-admin core node dist/bootstrap/admin-cli.js 2>&1 || true)
echo "$boot" | grep -q 'juz istnieje' || bad 'ponowny bootstrap nie jest idempotentny'

# 4. P1-B: magazyn blobow wymusza uwierzytelnienie S3 (zadanie bez podpisu i ze zlym kluczem = 403), a worker nie widzi sieci storage.
s3code() { dc --profile docs exec -T core node -e "fetch('http://minio:9000/acos-docs/x',{headers:process.argv[1]?{authorization:process.argv[1]}:{}}).then(r=>console.log(r.status)).catch(()=>console.log(0))" "$1" 2>/dev/null | tail -n1 | tr -d '[:space:]'; }
c_anon=$(s3code '')
[ "$c_anon" = 403 ] || bad "S3 bez podpisu powinno dac 403 (jest: $c_anon)"
c_bad=$(s3code 'AWS4-HMAC-SHA256 Credential=ZLYKLUCZ/20260101/us-east-1/s3/aws4_request, SignedHeaders=host, Signature=0000000000000000000000000000000000000000000000000000000000000000')
[ "$c_bad" = 403 ] || bad "S3 ze zlym kluczem powinno dac 403 (jest: $c_bad)"
w_reach=$(dc exec -T agent-worker node -e "fetch('http://minio:9333/cluster/status',{signal:AbortSignal.timeout(3000)}).then(r=>console.log(r.status)).catch(()=>console.log('brak'))" 2>/dev/null | tail -n1 | tr -d '[:space:]')
[ "$w_reach" = brak ] || bad "worker nie powinien widziec mastera magazynu (odpowiedz: $w_reach)"
# 4b. P1-A: worker laczy sie osobnym loginem app_worker, bez sekretu acos_app i bez MINIO_*.
wlogin=$(psql_q "SELECT count(*) FROM pg_stat_activity WHERE usename='acos_app_worker'")
{ [ -n "$wlogin" ] && [ "$wlogin" -ge 1 ]; } 2>/dev/null || bad 'worker nie laczy sie jako acos_app_worker'
dc exec -T agent-worker sh -c '[ ! -e /run/secrets/acos_app_password ] && ! env | grep -q "^MINIO_"' >/dev/null 2>&1 || bad 'worker ma acos_app_password lub MINIO_* w srodowisku'

[ "$fail" -eq 0 ] && echo 'fresh-install-real: OK'
exit "$fail"
