#!/usr/bin/env bash
# Chaos 3: restart Postgresa. Kryterium: baza wraca, core wznawia pracę sam, brak duplikatów, brak utraty zatwierdzonych danych.
set -uo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
chaos_guard; chaos_lock; chaos_preflight
before=$(count_submissions)
trigger_ksef_run
sleep "${CHAOS_KSEF_WARMUP:-10}"
log "restart $PG_C"
docker restart "$PG_C" >/dev/null || fail 'docker restart postgres nie powiódł się'
wait_pg || fail "postgres nie odpowiada w ${RECOVER_TIMEOUT}s"
[ -n "${KSEF_BG:-}" ] && { wait "$KSEF_BG" 2>/dev/null || true; }
assert_resumed
ksef_recovery_assert
assert_no_dups
assert_not_lost "$before"
# Spójność łańcucha audytu po twardym restarcie bazy.
if docker exec "$CORE_C" test -f dist/audit/verify.js 2>/dev/null; then
  docker exec "$CORE_C" node dist/audit/verify.js >/dev/null 2>&1 || fail 'łańcuch audytu niezgodny po restarcie Postgresa'
else
  log 'brak dist/audit/verify.js w core: weryfikacja audytu pominięta'
fi
chaos_finish postgres-restart
