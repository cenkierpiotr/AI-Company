#!/usr/bin/env bash
# Chaos 2: utrata NATS na 60 s (stop kontenera, potem start; nie ruszamy sieci docker).
# Kryterium: po powrocie core healthy, brak duplikatów, outbox się opróżnia bez ręcznej interwencji.
set -uo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
chaos_guard; chaos_lock; chaos_preflight
OUTAGE="${CHAOS_NATS_OUTAGE:-60}"
before=$(count_submissions)
restore_nats() { docker start "$NATS_C" >/dev/null 2>&1 || true; }
trap restore_nats EXIT
trigger_ksef_run
log "stop $NATS_C na ${OUTAGE}s"
docker stop -t 10 "$NATS_C" >/dev/null || fail 'docker stop nats nie powiódł się'
sleep "$OUTAGE"
log "start $NATS_C"
docker start "$NATS_C" >/dev/null || fail 'docker start nats nie powiódł się'
wait_healthy "$NATS_C" || fail "nats nie wrócił do stanu healthy w ${RECOVER_TIMEOUT}s"
[ -n "${KSEF_BG:-}" ] && { wait "$KSEF_BG" 2>/dev/null || true; }
assert_resumed
ksef_recovery_assert
# Outbox: niewysłane wiadomości starsze niż 10 min po powrocie NATS oznaczają brak wznowienia.
if psql_q -c "SELECT to_regclass('outbox_messages')" | grep -q outbox_messages; then
  w=0; q="SELECT count(*) FROM outbox_messages WHERE status = 'approved' AND sent_at IS NULL AND created_at < now() - interval '10 minutes'"
  n=$(psql_q -c "$q")
  while [ "$n" != 0 ] && [ "$w" -lt "$RECOVER_TIMEOUT" ]; do sleep 10; w=$((w + 10)); n=$(psql_q -c "$q"); done
  [ "$n" = 0 ] || fail "outbox: $n niewysłanych wiadomości po powrocie NATS"
fi
assert_no_dups
assert_not_lost "$before"
chaos_finish nats-outage
