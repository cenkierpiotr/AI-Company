#!/usr/bin/env bash
# Test guardu ciszy nocnej (M0-T20). Czas wstrzykiwany jako epoch UTC (NIGHT_GUARD_NOW_EPOCH),
# a strefa procesu jest celowo ustawiona na UTC: guard musi i tak liczyć w Europe/Warsaw.
set -u
GUARD="$(cd "$(dirname "$0")/.." && pwd)/night-guard.sh"
fail=0
ep() { TZ=UTC date -d "$1" +%s; } # moment podany jako UTC

# oczekiwany_kod opis epoch
check() {
  local want="$1" desc="$2" epoch="$3" got
  TZ=UTC NIGHT_GUARD_NOW_EPOCH="$epoch" bash "$GUARD" >/dev/null 2>&1
  got=$?
  if [ "$got" -ne "$want" ]; then
    echo "BŁĄD: $desc (oczekiwano $want, jest $got)" >&2
    fail=1
  else
    echo "ok: $desc"
  fi
}

# Zima: Warszawa = UTC+1
check 75 'zima 19:00 lokalnie (18:00 UTC) odmowa'      "$(ep '2026-12-01 18:00:00')"
check 75 'zima 19:30 lokalnie przy TZ=UTC odmowa'       "$(ep '2026-12-01 18:30:00')"
check 75 'zima 03:00 lokalnie odmowa'                   "$(ep '2026-12-02 02:00:00')"
check 75 'zima 06:54 lokalnie odmowa'                   "$(ep '2026-12-02 05:54:00')"
check 0  'zima 06:55 lokalnie dozwolone'                "$(ep '2026-12-02 05:55:00')"
check 0  'zima 12:00 lokalnie dozwolone'                "$(ep '2026-12-01 11:00:00')"
check 0  'zima 18:59 lokalnie dozwolone'                "$(ep '2026-12-01 17:59:00')"
# Lato: Warszawa = UTC+2
check 75 'lato 19:00 lokalnie (17:00 UTC) odmowa'       "$(ep '2026-07-01 17:00:00')"
check 0  'lato 18:30 lokalnie (16:30 UTC) dozwolone'    "$(ep '2026-07-01 16:30:00')"
# Pułapka: 18:30 UTC latem to 20:30 lokalnie (cisza), a naiwne date w UTC pokazałoby 1830 (ok)
check 75 'lato 20:30 lokalnie przy TZ=UTC odmowa'       "$(ep '2026-07-01 18:30:00')"

# Zły epoch to błąd konfiguracji (kod 2), nie ciche przepuszczenie.
TZ=UTC NIGHT_GUARD_NOW_EPOCH=abc bash "$GUARD" >/dev/null 2>&1
[ $? -eq 2 ] || { echo 'BŁĄD: niepoprawny epoch powinien dać kod 2' >&2; fail=1; }

# Brak ręcznego obejścia: zmienna w stylu BYPASS nie zmienia wyniku.
TZ=UTC NIGHT_GUARD_BYPASS=1 NIGHT_GUARD_NOW_EPOCH="$(ep '2026-12-01 18:30:00')" bash "$GUARD" >/dev/null 2>&1
[ $? -eq 75 ] || { echo 'BŁĄD: nie może istnieć obejście guardu' >&2; fail=1; }

# Guard nie może wołać date bez jawnego TZ (przegląd statyczny).
if grep -nE '(^|[^A-Za-z_=])date ' "$GUARD" | grep -v 'TZ=Europe/Warsaw' | grep -vE '^[0-9]+:\s*#' >/dev/null; then
  echo 'BŁĄD: wywołanie date bez TZ=Europe/Warsaw w night-guard.sh' >&2
  fail=1
fi

[ "$fail" -eq 0 ] && echo 'night-guard.test: OK'
exit "$fail"
