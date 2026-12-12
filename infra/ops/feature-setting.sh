#!/usr/bin/env bash
# Stan przelacznika z feature_settings dla skryptow ops. Uzycie: PSQL_CMD="docker exec ... psql -U acos -d acos -Atc" feature-setting.sh KLUCZ
# Wypisuje "on" albo "off" (brak wiersza = off); kod wyjscia 0 gdy on, 1 gdy off, 2 przy bledzie.
set -euo pipefail
: "${PSQL_CMD:?brak PSQL_CMD}"
key="${1:?podaj klucz}"
printf '%s' "$key" | grep -Eq '^[a-z][a-z0-9_]{1,62}$' || { echo "feature-setting: niepoprawny klucz" >&2; exit 2; }
# shellcheck disable=SC2086
v="$($PSQL_CMD "SELECT enabled::text FROM feature_settings WHERE key = '$key'")" || exit 2
if [ "$v" = "true" ]; then echo on; exit 0; fi
echo off; exit 1
