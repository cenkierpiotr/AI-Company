#!/usr/bin/env bash
# Test guardu godzinowego chaosu: poza 06:55-19:00 (Europe/Warsaw) kod 75, bez Dockera.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
rc=0
night=$(TZ=Europe/Warsaw date -d '2026-12-07 22:00' +%s)
CHAOS_NOW_EPOCH=$night bash "$HERE/../chaos/ksef-core-restart.sh" >/dev/null 2>&1; r=$?
[ "$r" -eq 75 ] || { echo "chaos-guard: noc oczekiwano 75, jest $r"; rc=1; }
early=$(TZ=Europe/Warsaw date -d '2026-12-07 06:30' +%s)
CHAOS_NOW_EPOCH=$early bash "$HERE/../chaos/nats-outage.sh" >/dev/null 2>&1; r=$?
[ "$r" -eq 75 ] || { echo "chaos-guard: 06:30 oczekiwano 75, jest $r"; rc=1; }
[ "$rc" -eq 0 ] && echo 'chaos-guard.test: OK'
exit "$rc"
