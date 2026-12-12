#!/usr/bin/env bash
# Uruchamia wszystkie scenariusze chaosu po kolei (staging acos-staging). Kody: 0 ok, 1 asercja, 2 konfiguracja, 75 poza oknem.
# Uruchamia kontroler, NIE CI: wymaga Dockera i działającego stagingu.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
rc=0
for s in ksef-core-restart nats-outage postgres-restart; do
  bash "$HERE/$s.sh"; r=$?
  [ "$r" -eq 75 ] && exit 75
  [ "$r" -ne 0 ] && rc=1
  sleep "${CHAOS_PAUSE:-30}"
done
exit "$rc"
