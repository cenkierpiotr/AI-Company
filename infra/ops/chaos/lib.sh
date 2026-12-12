#!/usr/bin/env bash
# Wspólne funkcje scenariuszy lekkiego chaosu (staging, projekt compose acos-staging).
# Plik jest source'owany; nie uruchamiać bezpośrednio.
# Kontenery: tylko nazwy z docker-compose.staging.yml. Zakaz: docker network prune, docker system prune.

CHAOS_HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OPS_DIR="$(dirname "$CHAOS_HERE")"
PG_C="${CHAOS_PG_CONTAINER:-acos-staging-postgres}"
NATS_C="${CHAOS_NATS_CONTAINER:-acos-staging-nats}"
CORE_C="${CHAOS_CORE_CONTAINER:-acos-staging-core}"
PG_USER="${POSTGRES_USER:-acos}"
PG_DB="${POSTGRES_DB:-acos}"
RECOVER_TIMEOUT="${CHAOS_RECOVER_TIMEOUT:-180}"
CHAOS_FAILS=0

log() { printf '[chaos %s] %s\n' "$(TZ=Europe/Warsaw date +%H:%M:%S)" "$*"; }
fail() { log "BŁĄD ASERCJI: $*" >&2; CHAOS_FAILS=$((CHAOS_FAILS + 1)); }

# Guard godzinowy: dozwolone 06:55-19:00 Europe/Warsaw, poza tym kod 75. Brak obejścia.
chaos_guard() {
  local hm
  if [ -n "${CHAOS_NOW_EPOCH:-}" ]; then hm=$(TZ=Europe/Warsaw date -d "@$CHAOS_NOW_EPOCH" +%H%M); else hm=$(TZ=Europe/Warsaw date +%H%M); fi
  local now=$((10#$hm))
  if [ "$now" -lt 655 ] || [ "$now" -ge 1900 ]; then
    echo "chaos: poza oknem 06:55-19:00 (Europe/Warsaw), teraz $hm; kod 75" >&2
    exit 75
  fi
  "$OPS_DIR/night-guard.sh" || exit $?
}

# Jeden scenariusz naraz (flock); dodatkowo ten sam lock chroni przed równoległym run-all.
chaos_lock() {
  command -v flock >/dev/null || { echo 'chaos: brak flock' >&2; exit 2; }
  exec 9>"${CHAOS_LOCK_FILE:-/tmp/acos-staging-chaos.lock}"
  flock -n 9 || { echo 'chaos: inny scenariusz chaosu już działa' >&2; exit 1; }
}

chaos_preflight() {
  command -v docker >/dev/null || { echo 'chaos: brak docker' >&2; exit 2; }
  local c
  for c in "$PG_C" "$NATS_C" "$CORE_C"; do
    [ "$(docker inspect -f '{{.State.Running}}' "$c" 2>/dev/null)" = true ] \
      || { echo "chaos: kontener $c nie działa (staging nie wstał?)" >&2; exit 2; }
  done
}

psql_q() { docker exec -i "$PG_C" psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 -tA "$@"; }

# Czeka aż kontener jest healthy (lub running, gdy brak healthchecka) i baza odpowiada.
wait_healthy() {
  local c="$1" t="${2:-$RECOVER_TIMEOUT}" i=0 st
  while [ "$i" -lt "$t" ]; do
    st=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{if .State.Running}}healthy{{end}}{{end}}' "$c" 2>/dev/null || true)
    [ "$st" = healthy ] && return 0
    sleep 2; i=$((i + 2))
  done
  return 1
}
wait_pg() {
  local i=0
  while [ "$i" -lt "$RECOVER_TIMEOUT" ]; do
    docker exec "$PG_C" pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1 && return 0
    sleep 2; i=$((i + 2))
  done
  return 1
}

# Asercje domenowe. Duplikat = ten sam idempotency_key (indeks unikalny to też broni, sprawdzamy dla pewności).
count_submissions() { psql_q -c 'SELECT count(*) FROM ksef_submissions'; }
dup_submissions() { psql_q -c 'SELECT count(*) FROM (SELECT idempotency_key FROM ksef_submissions GROUP BY 1 HAVING count(*) > 1) d'; }
dup_export() { psql_q -c 'SELECT count(*) FROM (SELECT ksef_number FROM ksef_export_invoices GROUP BY 1 HAVING count(*) > 1) d'; }
stuck_pending() { psql_q -c "SELECT count(*) FROM ksef_submissions WHERE status = 'pending' AND updated_at < now() - interval '10 minutes'"; }

assert_no_dups() {
  local d1 d2
  d1=$(dup_submissions); d2=$(dup_export)
  [ "$d1" = 0 ] || fail "duplikaty ksef_submissions (idempotency_key): $d1"
  [ "$d2" = 0 ] || fail "duplikaty ksef_export_invoices (ksef_number): $d2"
  [ "$d1" = 0 ] && [ "$d2" = 0 ] && log "OK: brak duplikatów"
}
# Liczba zgłoszeń nie może zmaleć (brak utraty danych).
assert_not_lost() {
  local before="$1" after
  after=$(count_submissions)
  [ "$after" -ge "$before" ] || fail "utrata danych: ksef_submissions $before -> $after"
}
# Wznowienie bez ręcznej interwencji: po timeoucie nie ma zawieszonych 'pending' starszych niż 10 min,
# a core jest healthy bez żadnej akcji operatora.
assert_resumed() {
  wait_healthy "$CORE_C" || fail "core nie wrócił do stanu healthy w ${RECOVER_TIMEOUT}s"
  # Status healthcheck Dockera opóźnia się (20 prób co 5 s), więc sprawdzamy też /healthz bezpośrednio (postgres i nats ok).
  local hz=0
  while [ "$hz" -lt "$RECOVER_TIMEOUT" ]; do
    docker exec "$CORE_C" node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1 && break
    sleep 2; hz=$((hz + 2))
  done
  [ "$hz" -lt "$RECOVER_TIMEOUT" ] || fail "core /healthz nie zwraca ok w ${RECOVER_TIMEOUT}s po zakłóceniu"
  local s
  s=$(stuck_pending)
  [ "$s" = 0 ] || log "uwaga: $s zgłoszeń pending starszych niż 10 min (sprawdź worker; ocena po dodatkowym oknie)"
  local waited=0
  while [ "$s" != 0 ] && [ "$waited" -lt "$RECOVER_TIMEOUT" ]; do sleep 10; waited=$((waited + 10)); s=$(stuck_pending); done
  [ "$s" = 0 ] || fail "zawieszone zgłoszenia pending po wznowieniu: $s"
}

# Opcjonalny wyzwalacz biegu KSeF (polecenie dostarcza kontroler), np. CHAOS_KSEF_TRIGGER='docker exec acos-staging-core node dist/cli.js ksef-run'.
trigger_ksef_run() {
  if [ -n "${CHAOS_KSEF_TRIGGER:-}" ]; then
    log "start biegu KSeF: $CHAOS_KSEF_TRIGGER"
    bash -c "$CHAOS_KSEF_TRIGGER" >/dev/null 2>&1 &
    KSEF_BG=$!
  else
    log "brak CHAOS_KSEF_TRIGGER: zakładam bieg KSeF uruchomiony przez kontrolera"
    KSEF_BG=''
  fi
}

# Po wznowieniu: kolejny (synchroniczny) bieg KSeF musi dokonczyc porzucona prace. Bez CHAOS_KSEF_TRIGGER asercje pomijamy z ostrzezeniem.
# Asercje: zero zgloszen 'pending' (nic nie wisi), tabele niepuste (test nie dziala na pustej tabeli), faktury eksportu bez duplikatow.
ksef_recovery_assert() {
  if [ -z "${CHAOS_KSEF_TRIGGER:-}" ]; then log 'uwaga: brak CHAOS_KSEF_TRIGGER, asercje odzysku pominięte (tabele mogą być puste)'; return 0; fi
  local out
  out=$(timeout "${CHAOS_RECOVER_TIMEOUT:-180}" bash -c "$CHAOS_KSEF_TRIGGER" 2>&1 | tail -1) || log "bieg odzysku zakończył się niezerowym kodem: $out"
  log "bieg odzysku KSeF: $out"
  local p subs inv
  p=$(psql_q -c "SELECT count(*) FROM ksef_submissions WHERE status = 'pending'")
  subs=$(count_submissions); inv=$(psql_q -c 'SELECT count(*) FROM ksef_export_invoices')
  [ "$p" = 0 ] || fail "po biegu odzysku wiszą zgłoszenia pending: $p"
  [ "$subs" -gt 0 ] || fail 'ksef_submissions puste mimo biegu KSeF (asercje na pustej tabeli)'
  [ "$inv" -gt 0 ] || fail 'ksef_export_invoices puste mimo biegu KSeF (asercje na pustej tabeli)'
  log "stan po odzysku: submissions=$subs, export_invoices=$inv, pending=$p"
}

chaos_finish() {
  local name="$1"
  if [ "$CHAOS_FAILS" -gt 0 ]; then log "$name: NIEZALICZONY ($CHAOS_FAILS błędów)" >&2; exit 1; fi
  log "$name: ZALICZONY"
}
