#!/usr/bin/env bash
# Chaos 1: restart core w trakcie biegu KSeF. Kryterium: brak duplikatów, wznowienie bez ręcznej interwencji.
# Wymaga działającego stagingu acos-staging. Okno 06:55-19:00 (kod 75 poza nim).
set -uo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
chaos_guard; chaos_lock; chaos_preflight
before=$(count_submissions)
log "ksef_submissions przed: $before"
trigger_ksef_run
sleep "${CHAOS_KSEF_WARMUP:-10}"
log "restart $CORE_C w trakcie biegu"
docker restart "$CORE_C" >/dev/null || fail 'docker restart core nie powiódł się'
[ -n "${KSEF_BG:-}" ] && { wait "$KSEF_BG" 2>/dev/null || true; }
assert_resumed
# Drugi bieg po restarcie (idempotencja i odzysk): ten sam trigger nie może tworzyć duplikatów i musi domknąć porzuconą pracę.
ksef_recovery_assert
assert_no_dups
assert_not_lost "$before"
chaos_finish ksef-core-restart
